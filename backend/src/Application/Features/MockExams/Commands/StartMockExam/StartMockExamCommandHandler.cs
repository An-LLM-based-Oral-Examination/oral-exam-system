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
        var rawAvailableQuestions = await MockQuestionBank.Approved(_context, request.CourseId)
            .Include(q => q.QuestionType)
            .Include(q => q.Items)
            .AsSplitQuery()
            // Pha 1: Tải danh sách câu hỏi ứng viên (chưa nạp sâu Rubric.Criteria của toàn bộ kho)
            // Pha 2 bên dưới sẽ nạp Rubric.Criteria cho đúng các câu được chọn
            .ToListAsync(cancellationToken);

        // Chặn tuyệt đối các câu hỏi Part 4 khỏi cả luồng 2 tầng lẫn luồng phẳng (SE) của MF-02
        var allAvailableQuestions = rawAvailableQuestions
            .Where(q => !PracticeQuestionAuthoringHelper.IsPart4Archetype(q.QuestionType?.ArchetypeCode?.Trim().ToUpperInvariant()))
            .ToList();

        var twoTier = MockExamTwoTierHelper.IsTwoTierBlueprint(course, structure);
        var legacyDifficulty = structure.EasyCount + structure.MediumCount + structure.HardCount == 0 &&
            string.IsNullOrWhiteSpace(course.MockExamDifficultyDistribution);
        Guid[] matchedIds = [];
        if (orderedBlueprintSlots.Count > 0 && (twoTier || !legacyDifficulty))
        {
            if (orderedBlueprintSlots.Any(x => x.Slot.QuestionType is not { IsActive: true }))
                return Result<StartMockExamResponse>.Failure("CONFLICT: Loại câu hỏi trong khung thi thử không còn hoạt động.");
            var requirements = orderedBlueprintSlots.Select(x => new MockQuestionBank.Requirement(
                x.Slot.QuestionType!, x.Slot.Difficulty, x.Slot.MinSubItems, x.Slot.MaxSubItems)).ToList();
            var pool = allAvailableQuestions.Select(q => new MockQuestionBank.Candidate(
                q.Id, q.QuestionTypeId, q.Difficulty, q.Items.Count, q.AudioObjectKey)).ToArray();
            Random.Shared.Shuffle(pool);
            var match = MockQuestionBank.Match(course, requirements, pool, legacyDifficulty);
            if (match.Error != null) return Result<StartMockExamResponse>.Failure(match.Error);
            matchedIds = match.Ids;
        }

        if (twoTier)
        {
            return await HandleTwoTierBlueprintAsync(
                request,
                course,
                structure,
                orderedBlueprintSections,
                orderedBlueprintSlots,
                matchedIds,
                quota,
                maxDailyQuota,
                defaultDurationMinutes,
                now,
                todayVn,
                cancellationToken);
        }

        // Flat sessions only render standard oral answers. Keep untyped legacy SE questions eligible.
        allAvailableQuestions.RemoveAll(q => q.QuestionType != null &&
            q.QuestionType.ArchetypeCode != QuestionArchetype.OralStandard);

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

        if (orderedBlueprintSlots.Count > 0)
        {
            useDifficulty = true;
            bloomDict = orderedBlueprintSlots.GroupBy(x => x.Slot.Difficulty, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.Count(), StringComparer.OrdinalIgnoreCase);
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
            // Legacy slots may only have the default difficulty, without a configured distribution.
            var legacySlots = orderedBlueprintSlots.Count > 0 &&
                structure.EasyCount + structure.MediumCount + structure.HardCount == 0 &&
                string.IsNullOrWhiteSpace(course.MockExamDifficultyDistribution);
            if (useDifficulty && !legacySlots)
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
                Part: new ResultSection(part.Id, part.OrderIndex, part.Title) { MaxPoints = slot.MaxPoints })))
            .OrderBy(x => x.GlobalOrderIndex).ToList();
        if (slots.Count > 0)
        {
            if (!slots.Select(x => x.GlobalOrderIndex).SequenceEqual(Enumerable.Range(1, selectedQuestions.Count)))
                return Result<StartMockExamResponse>.Failure("CONFLICT:" + ResultSection.Invalid);
            layout = JsonSerializer.Serialize(slots.Select(x => x.Part));
        }
        else if (!ResultSection.TryCreate(request.Sections, selectedQuestions.Count, out layout))
            return Result<StartMockExamResponse>.Failure("UNPROCESSABLE: " + ResultSection.Invalid);

        List<Guid> selectedIds;
        if (matchedIds.Length > 0)
        {
            selectedIds = matchedIds.ToList();
        }
        else if (slots.Count > 0)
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
        if (slots.Count > 0 && orderedBlueprintSections.All(s => s.DurationMinutes > 0 && s.Slots.Count > 0))
        {
            // The authored duration includes follow-ups, which share their parent's time window.
            durationMinutes = orderedBlueprintSections.Sum(s => s.DurationMinutes);
            layout = JsonSerializer.Serialize(orderedBlueprintSlots.Select(x => new TimedMockSlot(
                x.Section.Id, x.Section.OrderIndex, x.Section.Title, x.Section.DurationMinutes, x.Slot.MaxPoints)));
        }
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
            ExamInputMode: CourseLearningPolicyHelper.NormalizeExamInputMode(course.ExamInputMode),
            OralParts: MockSectionClock.OralParts(session)
        );

        return Result<StartMockExamResponse>.Success(response);
    }

    private async Task<Result<StartMockExamResponse>> HandleTwoTierBlueprintAsync(
        StartMockExamCommand request,
        Course course,
        ExamStructure structure,
        List<ExamStructureSection> orderedSections,
        List<(ExamStructureSection Section, ExamStructureSlot Slot)> orderedSlots,
        Guid[] matchedIds,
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

        var assembledSlots = orderedSlots.Select((entry, index) =>
            (entry.Section, entry.Slot, QuestionId: matchedIds[index])).ToList();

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
        var timed = orderedSections.All(s => s.DurationMinutes > 0);
        var layout = timed
            ? JsonSerializer.Serialize(assembledSlots.Select(x => new TimedMockSlot(
                x.Section.Id, x.Section.OrderIndex, x.Section.Title, x.Section.DurationMinutes)))
            : JsonSerializer.Serialize(assembledSlots.Select(x => new ResultSection(
                x.Section.Id, x.Section.OrderIndex, x.Section.Title)));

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
        var effectiveHasFollowUp = !timed && request.HasFollowUp && hasFollowUpCapableSlot;
        var durationMinutes = timed ? sumSectionDuration : effectiveHasFollowUp ? Math.Max(45, baseDuration + 15) : baseDuration;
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

            if ((string.Equals(archetype, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(archetype, QuestionArchetype.OralClozeReadAloud, StringComparison.OrdinalIgnoreCase))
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
        MockSectionClock.Attach(session, sectionDtos);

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
