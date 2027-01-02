using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Infrastructure.Persistence;

public static partial class DevelopmentDataSeeder
{
    private static readonly (int Index, string Code, Guid CourseId, Guid RubricId, Guid MockStructureId)[] EntPracticeBankTargets =
    [
        (1, "ENT001", CourseEnt001Id, RubricEnt001Id, MockStructureEnt001Id),
        (2, "ENT104", CourseEnt104Id, RubricEnt104Id, MockStructureEnt104Id),
        (3, "ENT203", CourseEnt203Id, RubricEnt203Id, MockStructureEnt203Id),
        (4, "ENT303", CourseEnt303Id, RubricEnt303Id, MockStructureEnt303Id),
        (5, "ENT403", CourseEnt403Id, RubricEnt403Id, MockStructureEnt403Id),
        (6, "ENT503", CourseEnt503Id, RubricEnt503Id, MockStructureEnt503Id)
    ];

    private static Guid MakeEntPracticeGuid(int courseIndex, int questionSeq, int itemIndex = 0) =>
        Guid.Parse($"00000000-0000-0000-000f-{courseIndex:D4}{questionSeq:D4}{itemIndex:D4}");

    internal static async Task EnsureEnglishPracticeBankAndMockBlueprintsAsync(
        OralExamDbContext context,
        CancellationToken cancellationToken)
    {
        var entCodes = EntPracticeBankTargets.Select(t => t.Code).ToArray();
        var entCourses = await context.Courses
            .Where(c => entCodes.Contains(c.Code))
            .ToListAsync(cancellationToken);
        if (entCourses.Count == 0)
        {
            return;
        }

        var courseByCode = entCourses.ToDictionary(c => c.Code, StringComparer.OrdinalIgnoreCase);
        var courseIds = entCourses.Select(c => c.Id).ToArray();

        var questionTypesByCourse = (await context.CourseQuestionTypes
            .Where(qt => courseIds.Contains(qt.CourseId) && qt.IsActive && qt.Code != null)
            .ToListAsync(cancellationToken))
            .GroupBy(qt => qt.CourseId)
            .ToDictionary(
                g => g.Key,
                g => g.ToDictionary(x => x.Code!, StringComparer.OrdinalIgnoreCase));

        var closByCourse = (await context.CourseClos
            .Where(c => courseIds.Contains(c.CourseId) && c.IsActive)
            .OrderBy(c => c.OrderIndex)
            .ToListAsync(cancellationToken))
            .GroupBy(c => c.CourseId)
            .ToDictionary(g => g.Key, g => g.Select(c => c.Id).ToList());

        var rubricsByCourse = (await context.Rubrics
            .Where(r => courseIds.Contains(r.CourseId) && r.IsActive)
            .ToListAsync(cancellationToken))
            .GroupBy(r => r.CourseId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var existingQuestions = await context.PracticeQuestions
            .Include(q => q.Items)
            .Where(q => courseIds.Contains(q.CourseId))
            .ToListAsync(cancellationToken);

        var existingMockStructures = await context.ExamStructures
            .Include(s => s.Sections)
                .ThenInclude(sec => sec.Slots)
            .AsSplitQuery()
            .Where(s => courseIds.Contains(s.CourseId) && s.StructureKind == ExamStructureKind.Mock && s.IsActive)
            .ToListAsync(cancellationToken);

        foreach (var target in EntPracticeBankTargets)
        {
            if (!courseByCode.TryGetValue(target.Code, out var course))
            {
                continue;
            }

            if (!questionTypesByCourse.TryGetValue(course.Id, out var typeMap))
            {
                continue;
            }

            if (!typeMap.TryGetValue("STANDARD", out var standardType)
                || !typeMap.TryGetValue("READ_ALOUD_CLOZE", out var clozeType)
                || !typeMap.TryGetValue("READING_MULTI_ORAL", out var readingType)
                || !typeMap.TryGetValue("LISTENING_SPEAKING", out var listeningType)
                || !typeMap.TryGetValue("ENGLISH_WRITING", out var writingType))
            {
                continue;
            }

            var courseClos = closByCourse.GetValueOrDefault(course.Id);
            var defaultCloId = courseClos is { Count: > 0 } ? courseClos[0] : (Guid?)null;
            var courseRubrics = rubricsByCourse.GetValueOrDefault(course.Id);
            var rubricId = courseRubrics?.FirstOrDefault(r => r.Id == target.RubricId)?.Id
                ?? courseRubrics?.FirstOrDefault()?.Id
                ?? target.RubricId;

            // 1. Backfill QuestionTypeId onto legacy seeded ENT PracticeQuestions lacking QuestionTypeId (preserving CloId).
            var courseQuestions = existingQuestions.Where(q => q.CourseId == course.Id).ToList();
            foreach (var legacyQ in courseQuestions.Where(q => !q.QuestionTypeId.HasValue))
            {
                legacyQ.QuestionTypeId = standardType.Id;
            }

            // 2. Seed English Part 1 - Part 3 PracticeQuestions + PracticeQuestionItems (strictly NO Part 4 in Practice/MOCK).
            // 2a. Part 1 Cloze A (Easy)
            UpsertPracticeQuestionWithItems(
                context,
                courseQuestions,
                new PracticeQuestion
                {
                    Id = MakeEntPracticeGuid(target.Index, 1),
                    CourseId = course.Id,
                    CloId = defaultCloId,
                    QuestionTypeId = clozeType.Id,
                    RubricId = rubricId,
                    Title = $"{target.Code} Part 1 - Cloze Read Aloud Set A",
                    Content = "Complete the 5 missing words using the first letter hint and read the completed sentences aloud:\n" +
                              "University students often manage busy schedules by planning their study (1) r_____ early each week. " +
                              "In the library, learners (2) f_____ on quiet reading and review lecture notes carefully. " +
                              "Working in small groups helps classmates (3) s_____ difficult ideas and build confidence. " +
                              "Good time management reduces exam (4) s_____ and supports healthy sleep habits. " +
                              "Consistent daily practice is the most reliable path to steady academic (5) p_____.",
                    SampleAnswer = "[Key: (1) routine, (2) focus, (3) share, (4) stress, (5) progress] " +
                                   "University students manage busy schedules by planning their study routine, focusing in the library, sharing ideas in groups, reducing stress, and making steady academic progress.",
                    KeyPoints = "[\"Blank 1: routine\",\"Blank 2: focus\",\"Blank 3: share\",\"Blank 4: stress\",\"Blank 5: progress\"]",
                    Difficulty = QuestionDifficulty.Easy,
                    BloomLevel = BloomLevel.Understand,
                    HasFollowUp = false,
                    FollowUpPrompt = null,
                    AuthoringConfigJson = "{\"partLabel\":\"Part 1\",\"allowTextInput\":true}",
                    ApprovalStatus = ApprovalStatus.Approved,
                    Source = QuestionSource.Manual,
                    IsActive = true,
                    IsDeleted = false,
                    CreatedAt = SeedTimestampUtc
                },
                [
                    (1, "Blank (1): planning their study r_____ early each week", "routine", "Accept exact word 'routine'."),
                    (2, "Blank (2): learners f_____ on quiet reading", "focus", "Accept exact word 'focus'."),
                    (3, "Blank (3): helps classmates s_____ difficult ideas", "share", "Accept exact word 'share'."),
                    (4, "Blank (4): reduces exam s_____ and supports healthy sleep", "stress", "Accept exact word 'stress'."),
                    (5, "Blank (5): steady academic p_____", "progress", "Accept exact word 'progress'.")
                ],
                target.Index,
                1);

            // 2b. Part 1 Cloze B (Easy)
            UpsertPracticeQuestionWithItems(
                context,
                courseQuestions,
                new PracticeQuestion
                {
                    Id = MakeEntPracticeGuid(target.Index, 2),
                    CourseId = course.Id,
                    CloId = courseClos is { Count: > 1 } ? courseClos[1] : defaultCloId,
                    QuestionTypeId = clozeType.Id,
                    RubricId = rubricId,
                    Title = $"{target.Code} Part 1 - Cloze Read Aloud Set B",
                    Content = "Complete the 5 missing words using the first letter hint and read the completed passage aloud:\n" +
                              "Digital learning platforms give students fast (1) a_____ to recorded lectures and reading materials. " +
                              "Before joining a live class discussion, it is helpful to (2) p_____ two short examples. " +
                              "Listening respectfully to other viewpoints creates a (3) p_____ classroom atmosphere. " +
                              "When unexpected technical problems happen, staying (4) c_____ helps the team solve them quickly. " +
                              "Clear communication remains an essential (5) s_____ in every modern workplace.",
                    SampleAnswer = "[Key: (1) access, (2) prepare, (3) positive, (4) calm, (5) skill] " +
                                   "Digital platforms provide fast access to lectures, preparing examples improves discussions, respectful listening builds a positive atmosphere, staying calm solves problems, and clear communication is an essential skill.",
                    KeyPoints = "[\"Blank 1: access\",\"Blank 2: prepare\",\"Blank 3: positive\",\"Blank 4: calm\",\"Blank 5: skill\"]",
                    Difficulty = QuestionDifficulty.Easy,
                    BloomLevel = BloomLevel.Understand,
                    HasFollowUp = false,
                    FollowUpPrompt = null,
                    AuthoringConfigJson = "{\"partLabel\":\"Part 1\",\"allowTextInput\":true}",
                    ApprovalStatus = ApprovalStatus.Approved,
                    Source = QuestionSource.Manual,
                    IsActive = true,
                    IsDeleted = false,
                    CreatedAt = SeedTimestampUtc
                },
                [
                    (1, "Blank (1): give students fast a_____ to recorded lectures", "access", "Accept exact word 'access'."),
                    (2, "Blank (2): it is helpful to p_____ two short examples", "prepare", "Accept exact word 'prepare'."),
                    (3, "Blank (3): creates a p_____ classroom atmosphere", "positive", "Accept exact word 'positive'."),
                    (4, "Blank (4): staying c_____ helps the team solve them", "calm", "Accept exact word 'calm'."),
                    (5, "Blank (5): remains an essential s_____ in every modern workplace", "skill", "Accept exact word 'skill'.")
                ],
                target.Index,
                2);

            // 2c. Part 2.1 Reading Multi-Oral (Medium, 3 sub-items)
            UpsertPracticeQuestionWithItems(
                context,
                courseQuestions,
                new PracticeQuestion
                {
                    Id = MakeEntPracticeGuid(target.Index, 3),
                    CourseId = course.Id,
                    CloId = courseClos is { Count: > 1 } ? courseClos[1] : defaultCloId,
                    QuestionTypeId = readingType.Id,
                    RubricId = rubricId,
                    Title = $"{target.Code} Part 2.1 - Academic Reading & Oral Responses",
                    Content = "Read the short passage carefully and answer the 3 spoken questions below:\n" +
                              "Many universities now combine traditional classroom lectures with flexible blended workshops. " +
                              "In these workshops, students review core concepts beforehand and spend class time practicing real case studies with peers. " +
                              "Instructors report that learners ask deeper questions and retain vocabulary longer when they apply ideas actively during class.",
                    SampleAnswer = "Universities blend traditional lectures with interactive workshops so students preview core material beforehand and practice case studies in class, leading to deeper questions and stronger long-term retention.",
                    KeyPoints = "[\"Identify the blended workshop format\",\"Explain how students prepare before class\",\"Summarize observed benefits for engagement and retention\"]",
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Apply,
                    HasFollowUp = false,
                    FollowUpPrompt = null,
                    AuthoringConfigJson = "{\"partLabel\":\"Part 2.1\",\"keepStimulusVisible\":true}",
                    ApprovalStatus = ApprovalStatus.Approved,
                    Source = QuestionSource.Manual,
                    IsActive = true,
                    IsDeleted = false,
                    CreatedAt = SeedTimestampUtc
                },
                [
                    (1, "What two teaching formats do many universities combine today?", "They combine traditional classroom lectures with flexible blended workshops.", "Mention lectures and blended workshops."),
                    (2, "What do students do before attending the workshop?", "Students review core concepts beforehand so they can practice case studies in class.", "Mention reviewing core concepts beforehand."),
                    (3, "What positive outcomes do instructors notice during these workshops?", "Learners ask deeper questions and retain vocabulary longer through active practice.", "Mention deeper questions and better retention.")
                ],
                target.Index,
                3);

            // 2d. Part 2.2 Listening & Multi-Question Speaking (Medium, private R2 audio_object_key, 5 sub-items)
            UpsertPracticeQuestionWithItems(
                context,
                courseQuestions,
                new PracticeQuestion
                {
                    Id = MakeEntPracticeGuid(target.Index, 4),
                    CourseId = course.Id,
                    CloId = courseClos is { Count: > 2 } ? courseClos[2] : defaultCloId,
                    QuestionTypeId = listeningType.Id,
                    RubricId = rubricId,
                    Title = $"{target.Code} Part 2.2 - Listening Passage & Oral Responses",
                    Content = "Listen to the campus announcement audio (maximum 2 plays) and answer the 5 spoken questions clearly.",
                    SampleAnswer = "Audio Transcript: Good morning students. The campus English Speaking Club will host a weekend workshop on Saturday from 9:00 AM to 11:30 AM in Room B204. " +
                                   "Guest mentors will share practical tips on pronunciation, note-taking, and confident presentations. " +
                                   "Registration is free for all enrolled students, and light refreshments will be provided after the Q&A session. Please bring your student ID card.",
                    KeyPoints = "[\"Event name: campus English Speaking Club workshop\",\"Time and room: Saturday 9:00 AM to 11:30 AM in Room B204\",\"Topics: pronunciation, note-taking, presentations\",\"Cost: free for enrolled students\",\"Requirement: bring student ID card\"]",
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Apply,
                    HasFollowUp = false,
                    FollowUpPrompt = null,
                    AudioObjectKey = $"exam-media/questions/{course.Id:D}/practice-listening-{target.Code.ToLowerInvariant()}-01.mp3",
                    AuthoringConfigJson = "{\"partLabel\":\"Part 2.2\",\"maxAudioPlays\":2,\"allowNotepad\":true}",
                    ApprovalStatus = ApprovalStatus.Approved,
                    Source = QuestionSource.Manual,
                    IsActive = true,
                    IsDeleted = false,
                    CreatedAt = SeedTimestampUtc
                },
                [
                    (1, "Which student organization is hosting the weekend workshop?", "The campus English Speaking Club is hosting the workshop.", "Mention English Speaking Club."),
                    (2, "On what day and at what time does the workshop take place?", "It takes place on Saturday from 9:00 AM to 11:30 AM.", "Include day and time range."),
                    (3, "In which room will the event be held?", "The workshop will be held in Room B204.", "Mention Room B204."),
                    (4, "Name two communication skills that guest mentors will discuss.", "Guest mentors will share tips on pronunciation, note-taking, and confident presentations.", "Mention at least two of the three topics."),
                    (5, "What item must students bring with them to attend?", "Students need to bring their student ID card.", "Mention student ID card.")
                ],
                target.Index,
                4);

            // 2e. Part 3 English Writing (Hard, TEXT_WRITING, 0 sub-items)
            UpsertPracticeQuestionWithItems(
                context,
                courseQuestions,
                new PracticeQuestion
                {
                    Id = MakeEntPracticeGuid(target.Index, 5),
                    CourseId = course.Id,
                    CloId = courseClos is { Count: > 3 } ? courseClos[3] : defaultCloId,
                    QuestionTypeId = writingType.Id,
                    RubricId = rubricId,
                    Title = $"{target.Code} Part 3 - Two-Paragraph Pros and Cons Writing",
                    Content = "Write a clear two-paragraph response (150-250 words) discussing both the advantages and disadvantages of using online learning tools for university language study.",
                    SampleAnswer = "Online learning tools offer major advantages for university language students, particularly flexibility and instant access to authentic audio materials. Learners can replay recorded dialogues at their own pace, track vocabulary flashcards anywhere, and receive immediate feedback on pronunciation or grammar exercises outside scheduled class hours.\n\n" +
                                   "However, relying solely on digital tools also presents notable drawbacks, such as frequent screen fatigue and fewer spontaneous face-to-face conversations. Without structured deadlines or live peer interaction, some students struggle to stay motivated. Combining online practice with regular classroom speaking sessions therefore yields the strongest academic results.",
                    KeyPoints = "[\"Paragraph 1 presents clear advantages with concrete examples\",\"Paragraph 2 presents clear disadvantages and balanced reasoning\",\"Demonstrates accurate grammar and academic linking words\",\"Stays within the 150-250 word target range\"]",
                    Difficulty = QuestionDifficulty.Hard,
                    BloomLevel = BloomLevel.Analyze,
                    HasFollowUp = false,
                    FollowUpPrompt = null,
                    AuthoringConfigJson = "{\"partLabel\":\"Part 3\",\"minWords\":150,\"maxWords\":250}",
                    ApprovalStatus = ApprovalStatus.Approved,
                    Source = QuestionSource.Manual,
                    IsActive = true,
                    IsDeleted = false,
                    CreatedAt = SeedTimestampUtc
                },
                [],
                target.Index,
                5);

            // 3. Upgrade MockStructureEnt* to 2-tier Section -> Slot (totaling 10.00m, 5 slots across Parts 1-3, NO Part 4).
            var mockStructure = existingMockStructures.FirstOrDefault(s => s.Id == target.MockStructureId)
                ?? existingMockStructures.FirstOrDefault(s => s.CourseId == course.Id);

            if (mockStructure is not null && mockStructure.Sections.Count == 0)
            {
                mockStructure.EasyCount = 2;
                mockStructure.MediumCount = 2;
                mockStructure.HardCount = 1;
                mockStructure.TotalQuestions = 5;
                mockStructure.DurationMinutes = 20;

                var sec1 = new ExamStructureSection
                {
                    Id = MakeEntPracticeGuid(target.Index, 91),
                    StructureId = mockStructure.Id,
                    OrderIndex = 1,
                    Title = "Part 1: Reading & Cloze",
                    Description = "Complete missing words and read short passages aloud.",
                    DurationMinutes = 6,
                    HasStrictSlotTimers = false,
                    AllowSlotCarryOver = false
                };
                var sec2 = new ExamStructureSection
                {
                    Id = MakeEntPracticeGuid(target.Index, 92),
                    StructureId = mockStructure.Id,
                    OrderIndex = 2,
                    Title = "Part 2: Reading & Listening",
                    Description = "Respond orally to a short reading passage and a private audio stimulus.",
                    DurationMinutes = 7,
                    HasStrictSlotTimers = false,
                    AllowSlotCarryOver = false
                };
                var sec3 = new ExamStructureSection
                {
                    Id = MakeEntPracticeGuid(target.Index, 93),
                    StructureId = mockStructure.Id,
                    OrderIndex = 3,
                    Title = "Part 3: Writing",
                    Description = "Write a concise two-paragraph essay on the given topic.",
                    DurationMinutes = 7,
                    HasStrictSlotTimers = false,
                    AllowSlotCarryOver = false
                };

                context.ExamStructureSections.AddRange(sec1, sec2, sec3);
                context.ExamStructureSlots.AddRange(
                    new ExamStructureSlot
                    {
                        Id = MakeEntPracticeGuid(target.Index, 94, 1),
                        SectionId = sec1.Id,
                        StructureId = mockStructure.Id,
                        SlotOrderInSection = 1,
                        GlobalOrderIndex = 1,
                        QuestionTypeId = clozeType.Id,
                        Difficulty = QuestionDifficulty.Easy,
                        BloomLevel = BloomLevel.Understand,
                        MaxPoints = 1.00m,
                        InputMode = ExamInputMode.VoiceOnly,
                        TranscriptBufferSeconds = null,
                        HasFollowUp = false,
                        MaxFollowUpQuestions = 0,
                        MinSubItems = 5,
                        MaxSubItems = 5,
                        GradingMode = SlotGradingMode.AudioNativeRubric,
                        KeepStimulusVisible = true
                    },
                    new ExamStructureSlot
                    {
                        Id = MakeEntPracticeGuid(target.Index, 94, 2),
                        SectionId = sec1.Id,
                        StructureId = mockStructure.Id,
                        SlotOrderInSection = 2,
                        GlobalOrderIndex = 2,
                        QuestionTypeId = clozeType.Id,
                        Difficulty = QuestionDifficulty.Easy,
                        BloomLevel = BloomLevel.Understand,
                        MaxPoints = 1.00m,
                        InputMode = ExamInputMode.VoiceOnly,
                        TranscriptBufferSeconds = null,
                        HasFollowUp = false,
                        MaxFollowUpQuestions = 0,
                        MinSubItems = 5,
                        MaxSubItems = 5,
                        GradingMode = SlotGradingMode.AudioNativeRubric,
                        KeepStimulusVisible = true
                    },
                    new ExamStructureSlot
                    {
                        Id = MakeEntPracticeGuid(target.Index, 94, 3),
                        SectionId = sec2.Id,
                        StructureId = mockStructure.Id,
                        SlotOrderInSection = 1,
                        GlobalOrderIndex = 3,
                        QuestionTypeId = readingType.Id,
                        Difficulty = QuestionDifficulty.Medium,
                        BloomLevel = BloomLevel.Apply,
                        MaxPoints = 2.00m,
                        InputMode = ExamInputMode.VoiceOnly,
                        TranscriptBufferSeconds = null,
                        HasFollowUp = false,
                        MaxFollowUpQuestions = 0,
                        MinSubItems = 3,
                        MaxSubItems = 3,
                        GradingMode = SlotGradingMode.AudioNativeRubric,
                        KeepStimulusVisible = true
                    },
                    new ExamStructureSlot
                    {
                        Id = MakeEntPracticeGuid(target.Index, 94, 4),
                        SectionId = sec2.Id,
                        StructureId = mockStructure.Id,
                        SlotOrderInSection = 2,
                        GlobalOrderIndex = 4,
                        QuestionTypeId = listeningType.Id,
                        Difficulty = QuestionDifficulty.Medium,
                        BloomLevel = BloomLevel.Apply,
                        MaxPoints = 2.50m,
                        InputMode = ExamInputMode.VoiceOnly,
                        TranscriptBufferSeconds = null,
                        HasFollowUp = false,
                        MaxFollowUpQuestions = 0,
                        MinSubItems = 5,
                        MaxSubItems = 5,
                        MaxAudioPlays = 2,
                        AllowNotepad = true,
                        KeepStimulusVisible = true,
                        GradingMode = SlotGradingMode.AudioNativeRubric
                    },
                    new ExamStructureSlot
                    {
                        Id = MakeEntPracticeGuid(target.Index, 94, 5),
                        SectionId = sec3.Id,
                        StructureId = mockStructure.Id,
                        SlotOrderInSection = 1,
                        GlobalOrderIndex = 5,
                        QuestionTypeId = writingType.Id,
                        Difficulty = QuestionDifficulty.Hard,
                        BloomLevel = BloomLevel.Analyze,
                        MaxPoints = 3.50m,
                        InputMode = ExamInputMode.VoiceWithTranscriptEdit,
                        TranscriptBufferSeconds = 60,
                        HasFollowUp = false,
                        MaxFollowUpQuestions = 0,
                        MinSubItems = 0,
                        MaxSubItems = 0,
                        GradingMode = SlotGradingMode.TextRubric,
                        KeepStimulusVisible = true
                    });
            }
        }

        await context.SaveChangesAsync(cancellationToken);
    }

    private static void UpsertPracticeQuestionWithItems(
        OralExamDbContext context,
        List<PracticeQuestion> courseQuestions,
        PracticeQuestion targetQuestion,
        (int OrderIndex, string PromptText, string ExpectedAnswer, string ScoringNotes)[] items,
        int courseIndex,
        int questionSeq)
    {
        var existing = courseQuestions.FirstOrDefault(q => q.Id == targetQuestion.Id);
        if (existing is null)
        {
            foreach (var (orderIndex, promptText, expectedAnswer, scoringNotes) in items)
            {
                targetQuestion.Items.Add(new PracticeQuestionItem
                {
                    Id = MakeEntPracticeGuid(courseIndex, questionSeq, orderIndex),
                    PracticeQuestionId = targetQuestion.Id,
                    OrderIndex = orderIndex,
                    PromptText = promptText,
                    ExpectedAnswer = expectedAnswer,
                    ScoringNotes = scoringNotes,
                    InternalWeight = 1.0000m,
                    CreatedAt = SeedTimestampUtc,
                    UpdatedAt = SeedTimestampUtc
                });
            }

            context.PracticeQuestions.Add(targetQuestion);
            courseQuestions.Add(targetQuestion);
            return;
        }

        existing.QuestionTypeId ??= targetQuestion.QuestionTypeId;
        existing.CloId ??= targetQuestion.CloId;
        if (string.IsNullOrWhiteSpace(existing.AudioObjectKey) && !string.IsNullOrWhiteSpace(targetQuestion.AudioObjectKey))
        {
            existing.AudioObjectKey = targetQuestion.AudioObjectKey;
        }
        if (string.IsNullOrWhiteSpace(existing.AuthoringConfigJson) && !string.IsNullOrWhiteSpace(targetQuestion.AuthoringConfigJson))
        {
            existing.AuthoringConfigJson = targetQuestion.AuthoringConfigJson;
        }

        foreach (var (orderIndex, promptText, expectedAnswer, scoringNotes) in items)
        {
            var itemId = MakeEntPracticeGuid(courseIndex, questionSeq, orderIndex);
            if (!existing.Items.Any(i => i.Id == itemId || i.OrderIndex == orderIndex))
            {
                context.PracticeQuestionItems.Add(new PracticeQuestionItem
                {
                    Id = itemId,
                    PracticeQuestionId = existing.Id,
                    OrderIndex = orderIndex,
                    PromptText = promptText,
                    ExpectedAnswer = expectedAnswer,
                    ScoringNotes = scoringNotes,
                    InternalWeight = 1.0000m,
                    CreatedAt = SeedTimestampUtc,
                    UpdatedAt = SeedTimestampUtc
                });
            }
        }
    }
}
