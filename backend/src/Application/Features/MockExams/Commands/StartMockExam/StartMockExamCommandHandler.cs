using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Helpers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.AcademicHierarchy;
using OralExamination.Application.Features.MockExams.Common;
using OralExamination.Application.Features.MockExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Application.Features.QuestionBank.Commands.GenerateQuestionsFromClo;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.MockExams.Commands.StartMockExam;

public sealed class StartMockExamCommandHandler : IRequestHandler<StartMockExamCommand, Result<StartMockExamResponse>>
{
    private readonly IApplicationDbContext _context;
    private readonly TimeProvider _clock;
    private readonly IStorageService? _storageService;

    public StartMockExamCommandHandler(
        IApplicationDbContext context,
        TimeProvider? clock = null,
        IStorageService? storageService = null)
    {
        _context = context;
        _clock = clock ?? TimeProvider.System;
        _storageService = storageService;
    }

    public async Task<Result<StartMockExamResponse>> Handle(StartMockExamCommand request, CancellationToken cancellationToken)
    {
        // One instant defines the accepted operation's day and all its timestamps,
        // even if a lock wait crosses midnight in Vietnam.
        var now = _clock.GetUtcNow().UtcDateTime;
        var todayVn = DateOnly.FromDateTime(now.AddHours(7));
        return await _context.ExecuteMockExamStartAsync(request.StudentId, request.CourseId, todayVn,
            ct => HandleLocked(request, now, todayVn, ct), cancellationToken);
    }

    private async Task<Result<StartMockExamResponse>> HandleLocked(StartMockExamCommand request, DateTime now,
        DateOnly todayVn, CancellationToken cancellationToken)
    {
        // 1. Kiểm tra môn học tồn tại và đang hoạt động
        var course = await _context.Courses
            .AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId && c.IsActive, cancellationToken);

        if (course == null)
        {
            return Result<StartMockExamResponse>.Failure("Môn học không tồn tại hoặc đã bị vô hiệu hóa.");
        }

        if (!await StudentCourseAccess.IsEnrolledAsync(_context, request.StudentId, request.CourseId, cancellationToken))
        {
            return Result<StartMockExamResponse>.Failure(StudentCourseAccess.Denied);
        }

        // 2. Kiểm tra Daily Quota Guard do Quản trị viên (Admin) cấu hình (Múi giờ GMT+7)
        var sysQuotaStr = await _context.SystemConfigs
            .AsNoTracking()
            .Where(c => c.Key == "max_mock_exams_per_day" || c.Key == "MaxMockExamsPerDay")
            .Select(c => c.Value)
            .FirstOrDefaultAsync(cancellationToken);
        var fallbackQuota = int.TryParse(sysQuotaStr, out var parsedSysQuota) && parsedSysQuota > 0 ? parsedSysQuota : 3;
        var maxDailyQuota = course.MaxMockExamsPerDay > 0 ? course.MaxMockExamsPerDay : fallbackQuota;

        var quota = await _context.MockExamQuotas
            .FirstOrDefaultAsync(q => q.StudentId == request.StudentId && q.CourseId == request.CourseId && q.QuotaDate == todayVn, cancellationToken);

        if (quota != null && quota.UsedCount >= maxDailyQuota)
        {
            return Result<StartMockExamResponse>.Failure($"QUOTA_EXCEEDED:Bạn đã sử dụng hết hạn ngạch thi thử trong ngày ({maxDailyQuota}/{maxDailyQuota} lượt) cho môn học này.");
        }

        var defaultTotalQuestions = course.MockExamTotalQuestions > 0 ? course.MockExamTotalQuestions : 5;
        var defaultDurationMinutes = course.MockExamDurationMinutes > 0 ? course.MockExamDurationMinutes : 30;
        var defaultBloomDistribution = !string.IsNullOrWhiteSpace(course.MockExamBloomDistribution)
            ? course.MockExamBloomDistribution
            : "{\"Remember\": 1, \"Understand\": 2, \"Apply\": 2}";

        // 3. Chỉ sử dụng cấu trúc đề thi thử (tách biệt hoàn toàn cấu trúc Đợt thi chính thức qua nguồn sự thật ExamStructureClassification).
        var structure = await _context.ExamStructures
            .Include(x => x.Sections)
                .ThenInclude(x => x.Slots)
                    .ThenInclude(sl => sl.QuestionType)
            .AsSplitQuery()
            .AsNoTracking()
            .Where(s => s.CourseId == request.CourseId && s.IsActive)
            .WhereMockOnly(_context)
            .OrderByDescending(s => s.CreatedAt)
            .FirstOrDefaultAsync(cancellationToken);

        if (structure == null)
        {
            return Result<StartMockExamResponse>.Failure("CONFLICT:Chưa có cấu trúc đề thi thử đang hoạt động cho môn học. Vui lòng liên hệ Trưởng bộ môn.");
        }

        // Chặn tuyệt đối Part 4 trong cấu trúc đề thi thử trước khi kiểm tra/tiêu hao hạn ngạch
        var orderedBlueprintSections = structure.Sections.OrderBy(s => s.OrderIndex).ToList();
        var orderedBlueprintSlots = orderedBlueprintSections
            .SelectMany(sec => sec.Slots
                .OrderBy(sl => sl.SlotOrderInSection)
                .Select(sl => (Section: sec, Slot: sl)))
            .OrderBy(x => x.Slot.GlobalOrderIndex)
            .ToList();

        if (orderedBlueprintSlots.Any(x => PracticeQuestionAuthoringHelper.IsPart4Archetype(x.Slot.QuestionType?.ArchetypeCode)))
        {
            return Result<StartMockExamResponse>.Failure(
                "UNPROCESSABLE: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK: Các dạng câu hỏi Part 4 (ORAL_REPRODUCTION, AI_ROLEPLAY, AUDIO_PROMPT_ORAL) không được phép sử dụng trong đề thi thử.");
        }

        // 5. Lấy danh sách câu hỏi từ kho practice_questions (CÔ LẬP TUYỆT ĐỐI VỚI exam_questions)
        var rawAvailableQuestions = await _context.PracticeQuestions
            .AsNoTracking()
            .Include(q => q.QuestionType)
            .Include(q => q.Items)
            .AsSplitQuery()
            // Pha 1: Tải danh sách câu hỏi ứng viên (chưa nạp sâu Rubric.Criteria của toàn bộ kho)
            // Pha 2 bên dưới sẽ nạp Rubric.Criteria cho đúng các câu được chọn
            .Where(q => q.CourseId == request.CourseId && q.IsActive && !q.IsDeleted && q.ApprovalStatus == ApprovalStatus.Approved)
            .ToListAsync(cancellationToken);

        // Chặn tuyệt đối các câu hỏi Part 4 khỏi cả luồng 2 tầng lẫn luồng phẳng (SE) của MF-02
        var allAvailableQuestions = rawAvailableQuestions
            .Where(q => !PracticeQuestionAuthoringHelper.IsPart4Archetype(q.QuestionType?.ArchetypeCode?.Trim().ToUpperInvariant()))
            .ToList();

        if (MockExamTwoTierHelper.IsTwoTierBlueprint(course, structure))
        {
            return await HandleTwoTierBlueprintAsync(
                request,
                course,
                structure,
                orderedBlueprintSections,
                orderedBlueprintSlots,
                allAvailableQuestions,
                quota,
                maxDailyQuota,
                defaultDurationMinutes,
                now,
                todayVn,
                cancellationToken);
        }

        var useDifficulty = !string.IsNullOrWhiteSpace(course.MockExamDifficultyDistribution);

        // 4. Giải mã cấu trúc ma trận Bloom / Độ khó
        Dictionary<string, int>? bloomDict = null;
        try
        {
            var bloomSource = useDifficulty
                ? course.MockExamDifficultyDistribution
                : !string.IsNullOrWhiteSpace(structure.BloomDistribution) && structure.BloomDistribution != "{}"
                    ? structure.BloomDistribution
                    : defaultBloomDistribution;
            if (!string.IsNullOrWhiteSpace(bloomSource))
            {
                bloomDict = JsonSerializer.Deserialize<Dictionary<string, int>>(bloomSource, new JsonSerializerOptions
                {
                    PropertyNameCaseInsensitive = true
                });
            }
        }
        catch
        {
            if (useDifficulty)
            {
                useDifficulty = false;
            }
        }

        if (bloomDict == null || bloomDict.Count == 0)
        {
            useDifficulty = false;
            bloomDict = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)
            {
                ["Remember"] = 1,
                ["Understand"] = 2,
                ["Apply"] = 2
            };
        }

        var difficultyQuestionSum = useDifficulty ? bloomDict.Values.Where(v => v > 0).Sum() : 0;
        var targetTotalQuestions = useDifficulty && difficultyQuestionSum > 0
            ? difficultyQuestionSum
            : structure.TotalQuestions > 0
                ? structure.TotalQuestions
                : defaultTotalQuestions;

        if (allAvailableQuestions.Count < targetTotalQuestions)
        {
            return Result<StartMockExamResponse>.Failure($"CONFLICT:Kho câu hỏi luyện tập của môn học hiện chỉ có {allAvailableQuestions.Count} câu, không đủ {targetTotalQuestions} câu theo cấu trúc đề thi.");
        }

        // 6. Thuật toán bốc đề theo Bloom Distribution kèm Fallback
        var questionsByBloom = allAvailableQuestions
            .GroupBy(q => useDifficulty ? q.Difficulty : q.BloomLevel, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.OrderBy(_ => Guid.NewGuid()).ToList(), StringComparer.OrdinalIgnoreCase);

        var selectedQuestions = new List<PracticeQuestion>();
        var usedIds = new HashSet<Guid>();

        // Bốc theo phân bổ Bloom đã cấu hình
        foreach (var kvp in bloomDict)
        {
            var level = kvp.Key;
            var countNeeded = kvp.Value;

            if (questionsByBloom.TryGetValue(level, out var availableInLevel))
            {
                var candidates = availableInLevel.Where(q => !usedIds.Contains(q.Id)).Take(countNeeded).ToList();
                foreach (var c in candidates)
                {
                    selectedQuestions.Add(c);
                    usedIds.Add(c.Id);
                }
            }
        }

        // Fallback: Nếu thiếu câu theo mức Bloom, bù từ các câu còn lại trong kho practice_questions của môn học
        if (selectedQuestions.Count < targetTotalQuestions)
        {
            if (useDifficulty)
            {
                return Result<StartMockExamResponse>.Failure(
                    "CONFLICT:Kho câu hỏi luyện tập chưa đủ câu theo phân bổ độ khó của môn học. Vui lòng liên hệ giảng viên.");
            }
            var remainingQuestions = allAvailableQuestions
                .Where(q => !usedIds.Contains(q.Id))
                .OrderBy(_ => Guid.NewGuid())
                .ToList();

            var needed = targetTotalQuestions - selectedQuestions.Count;
            var fillCandidates = remainingQuestions.Take(needed).ToList();
            foreach (var c in fillCandidates)
            {
                selectedQuestions.Add(c);
                usedIds.Add(c.Id);
            }
        }

        // Đảm bảo không vượt quá tổng số câu mục tiêu
        if (selectedQuestions.Count > targetTotalQuestions)
        {
            selectedQuestions = selectedQuestions.Take(targetTotalQuestions).ToList();
        }

        // Gắn câu hỏi theo đúng ranh giới Phần (Section) để nhãn Phần trên bảng điểm luôn khớp câu hỏi thực tế
        string? layout;
        var slots = structure.Sections.SelectMany(part => part.Slots
            .Select(slot => (
                slot.GlobalOrderIndex,
                SlotDifficulty: slot.Difficulty,
                Part: new ResultSection(part.Id, part.OrderIndex, part.Title))))
            .OrderBy(x => x.GlobalOrderIndex).ToList();
        if (slots.Count > 0)
        {
            if (!slots.Select(x => x.GlobalOrderIndex).SequenceEqual(Enumerable.Range(1, selectedQuestions.Count)))
                return Result<StartMockExamResponse>.Failure("CONFLICT:" + ResultSection.Invalid);
            layout = slots.Select(x => x.Part.Id).Distinct().Count() > 1
                ? System.Text.Json.JsonSerializer.Serialize(slots.Select(x => x.Part)) : null;
        }
        else if (!ResultSection.TryCreate(request.Sections, selectedQuestions.Count, out layout))
            return Result<StartMockExamResponse>.Failure("UNPROCESSABLE: " + ResultSection.Invalid);

        List<Guid> selectedIds;
        if (slots.Count > 0)
        {
            var shuffledPool = selectedQuestions.OrderBy(_ => Guid.NewGuid()).ToList();
            var shuffledAllAvailable = allAvailableQuestions.OrderBy(_ => Guid.NewGuid()).ToList();
            var assignedBySlot = new PracticeQuestion?[slots.Count];
            var takenIds = new HashSet<Guid>();

            for (int idx = 0; idx < slots.Count; idx++)
            {
                var desiredDifficulty = slots[idx].SlotDifficulty;
                if (string.IsNullOrWhiteSpace(desiredDifficulty)) continue;
                var match = shuffledPool.FirstOrDefault(q =>
                        !takenIds.Contains(q.Id)
                        && string.Equals(q.Difficulty, desiredDifficulty, StringComparison.OrdinalIgnoreCase))
                    ?? shuffledAllAvailable.FirstOrDefault(q =>
                        !takenIds.Contains(q.Id)
                        && string.Equals(q.Difficulty, desiredDifficulty, StringComparison.OrdinalIgnoreCase));
                if (match != null)
                {
                    assignedBySlot[idx] = match;
                    takenIds.Add(match.Id);
                }
            }

            var remainingPool = shuffledPool
                .Concat(shuffledAllAvailable)
                .Where(q => !takenIds.Contains(q.Id))
                .DistinctBy(q => q.Id)
                .ToList();
            var remainingCursor = 0;
            for (int idx = 0; idx < slots.Count; idx++)
            {
                assignedBySlot[idx] ??= remainingPool[remainingCursor++];
            }

            selectedIds = assignedBySlot.Select(q => q!.Id).ToList();
        }
        else
        {
            selectedIds = selectedQuestions.Select(q => q.Id).OrderBy(_ => Guid.NewGuid()).ToList();
        }
        var selectedEntitiesMap = await _context.PracticeQuestions
            .AsNoTracking()
            .Include(q => q.Clo)
            .Include(q => q.Rubric)
                .ThenInclude(r => r.Criteria)
            .Where(q => selectedIds.Contains(q.Id))
            .ToDictionaryAsync(q => q.Id, cancellationToken);
        selectedQuestions = selectedIds
            .Where(selectedEntitiesMap.ContainsKey)
            .Select(id => selectedEntitiesMap[id])
            .ToList();

        // 7. Cập nhật lượt thi trong ngày (Daily Quota)
        if (quota == null)
        {
            quota = new MockExamQuota
            {
                Id = Guid.NewGuid(),
                StudentId = request.StudentId,
                CourseId = request.CourseId,
                QuotaDate = todayVn,
                UsedCount = 1,
                UpdatedAt = now
            };
            _context.MockExamQuotas.Add(quota);
        }
        else
        {
            quota.UsedCount++;
            quota.UpdatedAt = now;
        }

        // 8. Tính toán thời lượng làm bài
        // Không Follow-up: thời lượng từ structure / course (mặc định 30 phút).
        // Có Follow-up: cộng thêm 15 phút (tối thiểu 45 phút).
        var baseDuration = structure.DurationMinutes > 0 ? structure.DurationMinutes : defaultDurationMinutes;
        var durationMinutes = request.HasFollowUp ? Math.Max(45, baseDuration + 15) : baseDuration;
        var startedAt = now;
        var expiresAt = startedAt.AddMinutes(durationMinutes);

        // 9. Cố định câu hỏi trong MockExamAnswers; ExamSet chỉ dành cho kho đề thi thật.
        var session = new MockExamSession
        {
            ResultSectionsJson = layout,
            Id = Guid.NewGuid(),
            StudentId = request.StudentId,
            CourseId = request.CourseId,
            HasFollowUp = request.HasFollowUp,
            StartedAt = startedAt,
            ExpiresAt = expiresAt,
            Status = "in_progress",
            TotalScore = null
        };

        for (int i = 0; i < selectedQuestions.Count; i++)
        {
            var q = selectedQuestions[i];
            session.Answers.Add(new MockExamAnswer
            {
                Id = Guid.NewGuid(),
                SessionId = session.Id,
                QuestionId = q.Id,
                OrderIndex = i + 1,
                AnswerText = null,
                TimeTakenSeconds = 0,
                Status = "pending",
                AnsweredAt = startedAt.AddMilliseconds(i),
                IsFollowUp = false,
                ParentAnswerId = null,
                PromptText = null
            });
        }

        _context.MockExamSessions.Add(session);

        // 10. Lưu đồng bộ xuống CSDL
        await _context.SaveChangesAsync(cancellationToken);

        // 11. Chuẩn bị DTO phản hồi (Câu hỏi phụ chỉ được sinh động sau khi sinh viên nộp câu trả lời)
        var questionDtos = selectedQuestions.Select((q, idx) =>
        {
            var criteriaDtos = q.Rubric?.Criteria != null
                ? q.Rubric.Criteria
                    .OrderBy(c => c.OrderIndex)
                    .Select(c => new MockExamRubricCriterionDto(c.CriterionName, c.MaxScore))
                    .ToList()
                : new List<MockExamRubricCriterionDto>();

            return new MockExamQuestionDto(
                Id: q.Id,
                OrderIndex: idx + 1,
                Title: q.Title,
                Content: q.Content,
                BloomLevel: q.BloomLevel,
                Difficulty: q.Difficulty,
                RubricCriteria: criteriaDtos,
                ImageUrl: q.ImageUrl,
                ImageDescription: q.ImageDescription,
                FollowUpPrompt: null,
                CloCode: q.Clo?.CloCode
            );
        }).ToList();

        var usedQuota = quota.UsedCount;
        var remainingQuota = Math.Max(0, maxDailyQuota - usedQuota);

        var sysBufferStr = await _context.SystemConfigs
            .AsNoTracking()
            .Where(c => c.Key == "TranscriptBufferSeconds")
            .Select(c => c.Value)
            .FirstOrDefaultAsync(cancellationToken);

        var transcriptBufferSeconds = CourseLearningPolicyHelper.ResolveTranscriptBufferSeconds(
            course.TranscriptBufferSeconds,
            sysBufferStr);

        var maxFollowUps = request.HasFollowUp
            ? Math.Clamp(course.MaxFollowUpQuestions > 0 ? course.MaxFollowUpQuestions : 2, 1, 5)
            : 0;

        var remainingSeconds = Math.Max(0, (int)Math.Ceiling((expiresAt - now).TotalSeconds));

        var response = new StartMockExamResponse(
            SessionId: session.Id,
            CourseId: course.Id,
            CourseCode: course.Code,
            CourseName: course.Name,
            HasFollowUp: request.HasFollowUp,
            DurationMinutes: durationMinutes,
            StartedAt: startedAt,
            ExpiresAt: expiresAt,
            UsedQuota: usedQuota,
            RemainingQuota: remainingQuota,
            MaxDailyQuota: maxDailyQuota,
            Questions: questionDtos,
            TranscriptBufferSeconds: transcriptBufferSeconds,
            MaxFollowUps: maxFollowUps,
            ServerNowUtc: now,
            RemainingSeconds: remainingSeconds,
            EnglishStt: SpeechCourseLanguage.UsesEnglishStt(course.AcademicProgram?.Code, course.Code),
            ExamInputMode: CourseLearningPolicyHelper.NormalizeExamInputMode(course.ExamInputMode)
        );

        return Result<StartMockExamResponse>.Success(response);
    }

    private async Task<Result<StartMockExamResponse>> HandleTwoTierBlueprintAsync(
        StartMockExamCommand request,
        Course course,
        ExamStructure structure,
        List<ExamStructureSection> orderedSections,
        List<(ExamStructureSection Section, ExamStructureSlot Slot)> orderedSlots,
        List<PracticeQuestion> allAvailableQuestions,
        MockExamQuota? quota,
        int maxDailyQuota,
        int defaultDurationMinutes,
        DateTime now,
        DateOnly todayVn,
        CancellationToken cancellationToken)
    {
        if (orderedSlots.Count == 0)
        {
            return Result<StartMockExamResponse>.Failure(
                "CONFLICT: MOCK_BANK_INSUFFICIENT: Cấu trúc đề thi thử 2 tầng chưa có Slot câu hỏi hợp lệ.");
        }

        // Loại bỏ mọi câu hỏi Part 4 khỏi nguồn bốc đề luyện tập/thi thử
        var eligibleBank = allAvailableQuestions
            .Where(q => !PracticeQuestionAuthoringHelper.IsPart4Archetype(q.QuestionType?.ArchetypeCode))
            .ToList();

        // 1. Lắp ráp đủ toàn bộ Slot TRƯỚC KHI trừ hạn ngạch ngày (Quota-Safety Order)
        var usedQuestionIds = new HashSet<Guid>();
        var assembledSlots = new List<(ExamStructureSection Section, ExamStructureSlot Slot, Guid QuestionId)>(orderedSlots.Count);

        foreach (var (section, slot) in orderedSlots)
        {
            var isListeningSlot = slot.QuestionType is not null
                && string.Equals(slot.QuestionType.ArchetypeCode, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase)
                && GenerateQuestionsFromCloCommandHandler.IsListeningQuestionType(slot.QuestionType);

            var slotCandidates = eligibleBank
                .Where(q => !usedQuestionIds.Contains(q.Id) && q.QuestionTypeId == slot.QuestionTypeId)
                .Where(q => slot.MinSubItems <= 0 || q.Items.Count >= slot.MinSubItems)
                .Where(q => !isListeningSlot || PracticeQuestionDtoHelper.IsValidCourseScopedPrivateAudioKey(q.AudioObjectKey, course.Id))
                .ToList();

            if (slotCandidates.Count == 0)
            {
                var typeLabel = slot.QuestionType?.Name ?? slot.QuestionTypeId.ToString();
                return Result<StartMockExamResponse>.Failure(
                    $"CONFLICT: MOCK_BANK_INSUFFICIENT: Kho câu hỏi luyện tập chưa đủ câu đạt chuẩn cho loại '{typeLabel}' (Slot #{slot.GlobalOrderIndex}).");
            }

            var chosen = slotCandidates
                .Where(q => string.Equals(q.Difficulty, slot.Difficulty, StringComparison.OrdinalIgnoreCase)
                            && (slot.MaxSubItems <= 0 || q.Items.Count <= slot.MaxSubItems))
                .OrderBy(_ => Guid.NewGuid())
                .FirstOrDefault()
                ?? slotCandidates
                    .Where(q => string.Equals(q.Difficulty, slot.Difficulty, StringComparison.OrdinalIgnoreCase))
                    .OrderBy(_ => Guid.NewGuid())
                    .FirstOrDefault()
                ?? slotCandidates
                    .Where(q => slot.MaxSubItems <= 0 || q.Items.Count <= slot.MaxSubItems)
                    .OrderBy(_ => Guid.NewGuid())
                    .FirstOrDefault()
                ?? slotCandidates
                    .OrderBy(_ => Guid.NewGuid())
                    .First();

            usedQuestionIds.Add(chosen.Id);
            assembledSlots.Add((section, slot, chosen.Id));
        }

        // Nạp đầy đủ Rubric, QuestionType, CLO, Items cho các câu đã chọn
        var selectedIds = assembledSlots.Select(x => x.QuestionId).ToList();
        var selectedEntitiesMap = await _context.PracticeQuestions
            .AsNoTracking()
            .Include(q => q.Clo)
            .Include(q => q.QuestionType)
            .Include(q => q.Items)
            .Include(q => q.Rubric)
                .ThenInclude(r => r.Criteria)
            .AsSplitQuery()
            .Where(q => selectedIds.Contains(q.Id))
            .ToDictionaryAsync(q => q.Id, cancellationToken);

        // Snapshot ResultSectionsJson cho cả trường hợp 1 Section hay nhiều Section để giữ ổn định version Blueprint
        var layout = JsonSerializer.Serialize(
            assembledSlots.Select(x => new ResultSection(x.Section.Id, x.Section.OrderIndex, x.Section.Title)));

        // 2. Sau khi lắp ráp thành công mới cập nhật Daily Quota
        if (quota == null)
        {
            quota = new MockExamQuota
            {
                Id = Guid.NewGuid(),
                StudentId = request.StudentId,
                CourseId = request.CourseId,
                QuotaDate = todayVn,
                UsedCount = 1,
                UpdatedAt = now
            };
            _context.MockExamQuotas.Add(quota);
        }
        else
        {
            quota.UsedCount++;
            quota.UpdatedAt = now;
        }

        var sumSectionDuration = orderedSections.Sum(s => s.DurationMinutes);
        var baseDuration = structure.DurationMinutes > 0
            ? structure.DurationMinutes
            : (sumSectionDuration > 0 ? sumSectionDuration : defaultDurationMinutes);
        var hasFollowUpCapableSlot = orderedSlots.Any(x => x.Slot.HasFollowUp);
        var effectiveHasFollowUp = request.HasFollowUp && hasFollowUpCapableSlot;
        var durationMinutes = effectiveHasFollowUp ? Math.Max(45, baseDuration + 15) : baseDuration;
        var startedAt = now;
        var expiresAt = startedAt.AddMinutes(durationMinutes);

        var session = new MockExamSession
        {
            ResultSectionsJson = layout,
            Id = Guid.NewGuid(),
            StudentId = request.StudentId,
            CourseId = request.CourseId,
            HasFollowUp = effectiveHasFollowUp,
            StartedAt = startedAt,
            ExpiresAt = expiresAt,
            Status = "in_progress",
            TotalScore = null
        };

        var answerSeq = 0;
        var orderedMainAnswers = new List<MockExamAnswer>();
        foreach (var (_, slot, qId) in assembledSlots)
        {
            var q = selectedEntitiesMap[qId];
            var archetype = slot.QuestionType?.ArchetypeCode ?? q.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard;

            if (string.Equals(archetype, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase)
                && q.Items is { Count: > 0 })
            {
                foreach (var item in q.Items.OrderBy(i => i.OrderIndex))
                {
                    var itemAnswer = new MockExamAnswer
                    {
                        Id = Guid.NewGuid(),
                        SessionId = session.Id,
                        QuestionId = q.Id,
                        QuestionItemId = item.Id,
                        OrderIndex = slot.GlobalOrderIndex,
                        AnswerText = null,
                        InputModality = "VOICE",
                        TimeTakenSeconds = 0,
                        Status = "pending",
                        AnsweredAt = startedAt.AddMilliseconds(answerSeq++),
                        IsFollowUp = false,
                        ParentAnswerId = null,
                        PromptText = null
                    };
                    session.Answers.Add(itemAnswer);
                    orderedMainAnswers.Add(itemAnswer);
                }
            }
            else
            {
                var modality = MockExamTwoTierHelper.ResolveSlotInputModality(archetype);
                var slotAnswer = new MockExamAnswer
                {
                    Id = Guid.NewGuid(),
                    SessionId = session.Id,
                    QuestionId = q.Id,
                    QuestionItemId = null,
                    OrderIndex = slot.GlobalOrderIndex,
                    AnswerText = null,
                    InputModality = modality,
                    TimeTakenSeconds = 0,
                    Status = "pending",
                    AnsweredAt = startedAt.AddMilliseconds(answerSeq++),
                    IsFollowUp = false,
                    ParentAnswerId = null,
                    PromptText = null
                };
                session.Answers.Add(slotAnswer);
                orderedMainAnswers.Add(slotAnswer);
            }
        }

        _context.MockExamSessions.Add(session);
        await _context.SaveChangesAsync(cancellationToken);

        var questionDtos = await MockExamTwoTierHelper.BuildQuestionDtosAsync(
            orderedMainAnswers,
            _storageService,
            course.Id,
            cancellationToken,
            selectedEntitiesMap);

        var sectionDtos = await MockExamTwoTierHelper.BuildSectionsDtoAsync(
            structure,
            orderedMainAnswers,
            _storageService,
            course.Id,
            cancellationToken,
            selectedEntitiesMap);

        var usedQuota = quota.UsedCount;
        var remainingQuota = Math.Max(0, maxDailyQuota - usedQuota);

        var sysBufferStr = await _context.SystemConfigs
            .AsNoTracking()
            .Where(c => c.Key == "TranscriptBufferSeconds")
            .Select(c => c.Value)
            .FirstOrDefaultAsync(cancellationToken);

        var transcriptBufferSeconds = CourseLearningPolicyHelper.ResolveTranscriptBufferSeconds(
            course.TranscriptBufferSeconds,
            sysBufferStr);

        var maxFollowUps = effectiveHasFollowUp
            ? Math.Clamp(course.MaxFollowUpQuestions > 0 ? course.MaxFollowUpQuestions : 2, 1, 5)
            : 0;

        var remainingSeconds = Math.Max(0, (int)Math.Ceiling((expiresAt - now).TotalSeconds));

        return Result<StartMockExamResponse>.Success(new StartMockExamResponse(
            SessionId: session.Id,
            CourseId: course.Id,
            CourseCode: course.Code,
            CourseName: course.Name,
            HasFollowUp: effectiveHasFollowUp,
            DurationMinutes: durationMinutes,
            StartedAt: startedAt,
            ExpiresAt: expiresAt,
            UsedQuota: usedQuota,
            RemainingQuota: remainingQuota,
            MaxDailyQuota: maxDailyQuota,
            Questions: questionDtos,
            TranscriptBufferSeconds: transcriptBufferSeconds,
            MaxFollowUps: maxFollowUps,
            ServerNowUtc: now,
            RemainingSeconds: remainingSeconds,
            EnglishStt: SpeechCourseLanguage.UsesEnglishStt(course.AcademicProgram?.Code, course.Code),
            ExamInputMode: CourseLearningPolicyHelper.NormalizeExamInputMode(course.ExamInputMode),
            Sections: sectionDtos));
    }
}
