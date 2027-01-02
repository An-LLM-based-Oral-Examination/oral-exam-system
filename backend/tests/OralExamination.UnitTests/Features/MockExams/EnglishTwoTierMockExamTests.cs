using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.MockExams.Common;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.MockExams.Commands.StartMockExam;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamAnswer;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamSession;
using OralExamination.Application.Features.MockExams.DTOs;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamSessionDetail;
using OralExamination.Application.Features.MockExams.Queries.ResumeMockExamSession;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.UnitTests.TestSupport;
using Xunit;

namespace OralExamination.UnitTests.Features.MockExams;

public sealed class EnglishTwoTierMockExamTests
{
    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"Ent2TierMock_{Guid.NewGuid():N}")
            .Options);

    private sealed record SeededEnglishMockEnv(
        Course Course,
        User Student,
        ExamStructure Structure,
        CourseQuestionType ClozeType,
        CourseQuestionType ReadingType,
        CourseQuestionType ListeningType,
        CourseQuestionType WritingType,
        CourseQuestionType RoleplayType,
        PracticeQuestion ClozeQ,
        PracticeQuestion ReadingQ,
        PracticeQuestion ListeningQ,
        PracticeQuestion WritingQ);

    private static async Task<SeededEnglishMockEnv> SeedEnglishMockAsync(
        OralExamDbContext db,
        bool includeListeningAudio = true,
        bool enrollStudent = true)
    {
        var head = new User { Id = Guid.NewGuid(), Email = "head.m4@fpt.edu.vn", FullName = "Head M4", Role = UserRole.DepartmentHead, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.m4@fpt.edu.vn", FullName = "Student M4", Role = UserRole.Student, IsActive = true };
        var sem = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "ENT403",
            Name = "English Preparation 4",
            SemesterId = sem.Id,
            AcademicProgramId = program.Id,
            AcademicProgram = program,
            DepartmentHeadUserId = head.Id,
            MaxMockExamsPerDay = 3,
            ExamInputMode = ExamInputMode.VoiceOnly,
            IsActive = true
        };

        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "English 10.0 Rubric",
            TotalMaxScore = 10.00m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Task Achievement", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Coherence & Cohesion", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 2 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Lexical Resource", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 3 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Grammatical Range & Accuracy", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 4 }
            ]
        };

        var clozeType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Part 1 Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var readingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READING_MULTI_ORAL", Name = "Part 2.1 Reading", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 2, IsActive = true, CreatedBy = head.Id };
        var listeningType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "LISTENING_SPEAKING", Name = "Part 2.2 Listening", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 3, IsActive = true, CreatedBy = head.Id };
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ENGLISH_WRITING", Name = "Part 3 Writing", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 4, IsActive = true, CreatedBy = head.Id };
        var roleplayType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Part 4 Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, DisplayOrder = 5, IsActive = true, CreatedBy = head.Id };

        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "ENT403 2-Tier Mock",
            StructureKind = ExamStructureKind.Mock,
            TotalQuestions = 4,
            DurationMinutes = 20,
            BloomDistribution = "{}",
            IsActive = true
        };

        var sec1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1: Reading & Cloze", DurationMinutes = 6 };
        var sec2 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 2, Title = "Part 2: Reading & Listening", DurationMinutes = 7 };
        var sec3 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 3, Title = "Part 3: Writing", DurationMinutes = 7 };

        sec1.Slots.Add(new ExamStructureSlot
        {
            Id = Guid.NewGuid(), SectionId = sec1.Id, StructureId = structure.Id,
            SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = clozeType.Id,
            Difficulty = QuestionDifficulty.Easy, MaxPoints = 2.00m, MinSubItems = 5, MaxSubItems = 5,
            InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.AudioNativeRubric, KeepStimulusVisible = true
        });
        sec2.Slots.Add(new ExamStructureSlot
        {
            Id = Guid.NewGuid(), SectionId = sec2.Id, StructureId = structure.Id,
            SlotOrderInSection = 1, GlobalOrderIndex = 2, QuestionTypeId = readingType.Id,
            Difficulty = QuestionDifficulty.Medium, MaxPoints = 2.50m, MinSubItems = 3, MaxSubItems = 3,
            InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.AudioNativeRubric, KeepStimulusVisible = true
        });
        sec2.Slots.Add(new ExamStructureSlot
        {
            Id = Guid.NewGuid(), SectionId = sec2.Id, StructureId = structure.Id,
            SlotOrderInSection = 2, GlobalOrderIndex = 3, QuestionTypeId = listeningType.Id,
            Difficulty = QuestionDifficulty.Medium, MaxPoints = 2.50m, MinSubItems = 5, MaxSubItems = 5,
            MaxAudioPlays = 2, AllowNotepad = true, KeepStimulusVisible = true,
            InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.AudioNativeRubric
        });
        sec3.Slots.Add(new ExamStructureSlot
        {
            Id = Guid.NewGuid(), SectionId = sec3.Id, StructureId = structure.Id,
            SlotOrderInSection = 1, GlobalOrderIndex = 4, QuestionTypeId = writingType.Id,
            Difficulty = QuestionDifficulty.Hard, MaxPoints = 3.00m, MinSubItems = 0, MaxSubItems = 0,
            InputMode = ExamInputMode.VoiceWithTranscriptEdit, TranscriptBufferSeconds = 60, GradingMode = SlotGradingMode.TextRubric, KeepStimulusVisible = true
        });
        structure.Sections.Add(sec1);
        structure.Sections.Add(sec2);
        structure.Sections.Add(sec3);

        var clozeQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = clozeType.Id,
            RubricId = rubric.Id,
            Title = "Part 1 Cloze Passage",
            Content = "Fill in (1) r_____, (2) f_____, (3) s_____, (4) s_____, (5) p_____.",
            SampleAnswer = "[Key: (1) routine, (2) focus, (3) share, (4) stress, (5) progress] Daily study routine.",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            Items =
            [
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "Blank (1)", ExpectedAnswer = "routine", InternalWeight = 1.0000m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "Blank (2)", ExpectedAnswer = "focus", InternalWeight = 1.0000m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 3, PromptText = "Blank (3)", ExpectedAnswer = "share", InternalWeight = 1.0000m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 4, PromptText = "Blank (4)", ExpectedAnswer = "stress", InternalWeight = 1.0000m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 5, PromptText = "Blank (5)", ExpectedAnswer = "progress", InternalWeight = 1.0000m }
            ]
        };

        var readingQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = readingType.Id,
            RubricId = rubric.Id,
            Title = "Part 2.1 Blended Learning",
            Content = "Universities blend lectures with workshops.",
            SampleAnswer = "Blended workshops encourage active learning.",
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            Items =
            [
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "Reading Q1?", ExpectedAnswer = "Lectures and workshops", InternalWeight = 1.0000m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "Reading Q2?", ExpectedAnswer = "Review beforehand", InternalWeight = 2.0000m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 3, PromptText = "Reading Q3?", ExpectedAnswer = "Deeper retention", InternalWeight = 1.0000m }
            ]
        };

        var listeningQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = listeningType.Id,
            RubricId = rubric.Id,
            Title = "Part 2.2 Campus Club",
            Content = "Listen to the campus announcement and answer 5 questions.",
            SampleAnswer = "The English Speaking Club meets Saturday at 9 AM in Room B204.",
            AudioObjectKey = includeListeningAudio
                ? $"exam-media/questions/{course.Id:D}/0123456789abcdef0123456789abcdef.mp3"
                : null,
            AuthoringConfigJson = "{\"maxAudioPlays\":2}",
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            Items =
            [
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "Listening Q1?", ExpectedAnswer = "English Speaking Club", InternalWeight = 1.0000m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "Listening Q2?", ExpectedAnswer = "Saturday 9 AM", InternalWeight = 1.0000m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 3, PromptText = "Listening Q3?", ExpectedAnswer = "Room B204", InternalWeight = 1.0000m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 4, PromptText = "Listening Q4?", ExpectedAnswer = "Pronunciation and notes", InternalWeight = 1.0000m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 5, PromptText = "Listening Q5?", ExpectedAnswer = "Student ID card", InternalWeight = 1.0000m }
            ]
        };

        var writingQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = writingType.Id,
            RubricId = rubric.Id,
            Title = "Part 3 Essay",
            Content = "Discuss pros and cons of online learning tools in two paragraphs.",
            SampleAnswer = new string('W', 120),
            Difficulty = QuestionDifficulty.Hard,
            BloomLevel = BloomLevel.Analyze,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        db.Users.AddRange(head, student);
        db.Semesters.Add(sem);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.Rubrics.Add(rubric);
        db.CourseQuestionTypes.AddRange(clozeType, readingType, listeningType, writingType, roleplayType);
        db.ExamStructures.Add(structure);
        db.PracticeQuestions.AddRange(clozeQ, readingQ, listeningQ, writingQ);
        await db.SaveChangesAsync();

        if (enrollStudent)
        {
            await StudentEnrollmentFixture.EnrollAsync(db, course.Id, student.Id);
        }

        return new SeededEnglishMockEnv(
            course, student, structure,
            clozeType, readingType, listeningType, writingType, roleplayType,
            clozeQ, readingQ, listeningQ, writingQ);
    }

    private static Mock<IStorageService> CreateStorageMock()
    {
        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        storage.Setup(x => x.CreatePresignedDownloadUrlAsync(
                It.IsAny<string>(),
                TimeSpan.FromMinutes(5),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, TimeSpan ttl, CancellationToken _) =>
                new StoragePresignedDownloadResult($"https://presigned.local/{key}?ttl=300", key, DateTime.UtcNow.Add(ttl)));
        return storage;
    }

    [Fact]
    public async Task StartAndResume_2TierEnglishMock_AssemblesSectionsPreCreatesAnswersAndExposesPresignedAudioWithoutExpectedAnswers()
    {
        await using var db = CreateDb();
        var env = await SeedEnglishMockAsync(db);
        var storageMock = CreateStorageMock();

        var startRes = await new StartMockExamCommandHandler(db, storageService: storageMock.Object)
            .Handle(new StartMockExamCommand(env.Course.Id, env.Student.Id, HasFollowUp: false), CancellationToken.None);

        startRes.IsSuccess.Should().BeTrue(startRes.Error);
        var started = startRes.Value!;
        started.DurationMinutes.Should().Be(20);
        started.UsedQuota.Should().Be(1);
        started.RemainingQuota.Should().Be(2);
        started.Questions.Should().HaveCount(4);
        started.Sections.Should().NotBeNull().And.HaveCount(3);

        var sec2 = started.Sections![1];
        sec2.Slots.Should().HaveCount(2);
        sec2.Slots[0].Items.Should().HaveCount(3);
        sec2.Slots[0].Answers.Should().HaveCount(3);
        sec2.Slots[0].InputModality.Should().Be("VOICE");
        sec2.Slots[1].AudioPreviewUrl.Should().StartWith("https://presigned.local/exam-media/questions/");
        sec2.Slots[1].MaxAudioPlays.Should().Be(2);
        sec2.Slots[1].AllowNotepad.Should().BeTrue();
        sec2.Slots[1].Items.Should().HaveCount(5);
        sec2.Slots[1].Answers.Should().HaveCount(5);

        var sec3 = started.Sections[2];
        sec3.Slots.Single().InputModality.Should().Be("TEXT");
        sec3.Slots.Single().Answers.Should().ContainSingle(a => a.InputModality == "TEXT");

        // Ensure ExpectedAnswer / ScoringNotes NEVER appear in serialized student DTOs
        var serialized = JsonSerializer.Serialize(started);
        serialized.ToLowerInvariant().Should().NotContain("expectedanswer");
        serialized.ToLowerInvariant().Should().NotContain("scoringnotes");
        serialized.Should().NotContain("routine"); // hidden expected answer

        // Verify DB pre-created rows: 5 Cloze + 3 Reading + 5 Listening + 1 Writing = 14
        var dbSession = await db.MockExamSessions
            .Include(s => s.Answers)
            .SingleAsync(s => s.Id == started.SessionId);
        dbSession.Answers.Should().HaveCount(14);
        dbSession.ResultSectionsJson.Should().NotBeNullOrWhiteSpace();


        var resumeRes = await new ResumeMockExamSessionQueryHandler(db, storageMock.Object)
            .Handle(new ResumeMockExamSessionQuery(started.SessionId, env.Student.Id), CancellationToken.None);
        resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);
        resumeRes.Value!.Questions.Should().HaveCount(4);
        resumeRes.Value.Sections.Should().HaveCount(3);
        resumeRes.Value.Sections![1].Slots[1].AudioPreviewUrl.Should().StartWith("https://presigned.local/");

        // Zero R2 uploads occurred
        storageMock.Verify(x => x.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>()), Times.Never);
        storageMock.Verify(x => x.CreatePresignedUploadUrlAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task StartMockExam_InsufficientBankOrMissingPrivateAudio_Returns409WithoutConsumingQuota()
    {
        await using var db = CreateDb();
        var env = await SeedEnglishMockAsync(db, includeListeningAudio: false);

        var res = await new StartMockExamCommandHandler(db)
            .Handle(new StartMockExamCommand(env.Course.Id, env.Student.Id, false), CancellationToken.None);

        res.IsSuccess.Should().BeFalse();
        res.Error.Should().StartWith("CONFLICT: MOCK_BANK_INSUFFICIENT:");
        (await db.MockExamQuotas.AnyAsync()).Should().BeFalse();
        (await db.MockExamSessions.AnyAsync()).Should().BeFalse();
    }

    [Fact]
    public async Task StartMockExam_Part4SlotInBlueprint_Returns422WithoutConsumingQuota()
    {
        await using var db = CreateDb();
        var env = await SeedEnglishMockAsync(db);
        var part4Slot = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = env.Structure.Sections.First().Id,
            StructureId = env.Structure.Id,
            SlotOrderInSection = 2,
            GlobalOrderIndex = 5,
            QuestionTypeId = env.RoleplayType.Id,
            Difficulty = QuestionDifficulty.Medium,
            MaxPoints = 1.00m,
            InputMode = ExamInputMode.VoiceOnly,
            GradingMode = SlotGradingMode.AudioNativeRubric
        };
        db.ExamStructureSlots.Add(part4Slot);
        await db.SaveChangesAsync();

        var res = await new StartMockExamCommandHandler(db)
            .Handle(new StartMockExamCommand(env.Course.Id, env.Student.Id, false), CancellationToken.None);

        res.IsSuccess.Should().BeFalse();
        res.Error.Should().Contain("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");
        (await db.MockExamQuotas.AnyAsync()).Should().BeFalse();
        (await db.MockExamSessions.AnyAsync()).Should().BeFalse();
    }

    [Fact]
    public async Task StartMockExam_UnenrolledStudent_Returns403_AndGmt7Quota_Returns429()
    {
        await using var db = CreateDb();
        var env = await SeedEnglishMockAsync(db, enrollStudent: false);

        var unenrolled = await new StartMockExamCommandHandler(db)
            .Handle(new StartMockExamCommand(env.Course.Id, env.Student.Id, false), CancellationToken.None);
        unenrolled.IsSuccess.Should().BeFalse();
        unenrolled.Error.Should().StartWith("FORBIDDEN:");

        await StudentEnrollmentFixture.EnrollAsync(db, env.Course.Id, env.Student.Id);
        env.Course.MaxMockExamsPerDay = 1;
        await db.SaveChangesAsync();

        var first = await new StartMockExamCommandHandler(db)
            .Handle(new StartMockExamCommand(env.Course.Id, env.Student.Id, false), CancellationToken.None);
        first.IsSuccess.Should().BeTrue(first.Error);

        var second = await new StartMockExamCommandHandler(db)
            .Handle(new StartMockExamCommand(env.Course.Id, env.Student.Id, false), CancellationToken.None);
        second.IsSuccess.Should().BeFalse();
        second.Error.Should().StartWith("QUOTA_EXCEEDED:");
    }

    [Fact]
    public async Task SectionClock_UsesSnapshot_AndAcceptsOneFinalUploadAtBoundary()
    {
        await using var db = CreateDb();
        var env = await SeedEnglishMockAsync(db);
        var result = await new StartMockExamCommandHandler(db, storageService: CreateStorageMock().Object)
            .Handle(new StartMockExamCommand(env.Course.Id, env.Student.Id, false), default);
        var started = result.Value!;
        started.Sections!.Select(p => p.EndsAtRemainingSeconds).Should().Equal(840, 420, 0);
        var session = await db.MockExamSessions.SingleAsync(s => s.Id == started.SessionId);
        var first = new MockExamAnswer { OrderIndex = 1, Status = "pending" };
        var end = session.StartedAt.AddMinutes(6);
        MockSectionClock.Validate(session, first, end.AddSeconds(-1), false).Should().BeNull();
        MockSectionClock.Validate(session, first, end, false).Should().NotBeNull();
        MockSectionClock.Validate(session, first, end.AddSeconds(2), true).Should().BeNull();
        MockSectionClock.Validate(session, first, end.AddSeconds(10), true).Should().NotBeNull();
        first.Status = "answered";
        first.AnsweredAt = end.AddMinutes(-1);
        MockSectionClock.Validate(session, first, end, true).Should().BeNull();
        first.AnsweredAt = end;
        MockSectionClock.Validate(session, first, end, true).Should().NotBeNull();
        MockExamClockHelper.ResolveBaseDurationMinutes(session, 50).Should().Be(20);
        MockSectionClock.Validate(session, first, end.AddMinutes(2), false).Should().NotBeNull();
        MockSectionClock.Validate(session, first, end.AddMinutes(3), false).Should().NotBeNull();
        session.ResultSectionsJson = null;
        MockSectionClock.Validate(session, first, end.AddMinutes(3), false).Should().BeNull();
    }

    [Fact]
    public async Task SubmitAnswerAndSession_2TierEnglishMock_EnforcesModalitiesAndNormalizesTo10()
    {
        await using var db = CreateDb();
        var env = await SeedEnglishMockAsync(db);
        var storageMock = CreateStorageMock();

        var startRes = await new StartMockExamCommandHandler(db, storageService: storageMock.Object)
            .Handle(new StartMockExamCommand(env.Course.Id, env.Student.Id, HasFollowUp: false), CancellationToken.None);
        startRes.IsSuccess.Should().BeTrue(startRes.Error);
        var sessionId = startRes.Value!.SessionId;

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(x => x.NormalizeTranscript(It.IsAny<string>())).Returns<string>(s => s);
        sttMock.Setup(x => x.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Stream _, string fileName, string? _, CancellationToken _) =>
            {
                var text = fileName.Contains("cloze", StringComparison.OrdinalIgnoreCase)
                    ? fileName.Split('.')[0].Split('-')[1] // 4/5 = 8.00
                    : $"Spoken answer for {fileName}";
                return new SpeechTranscriptionResult(text, text, "CloudflareWhisper", false, null, 0.95);
            });

        var answerHandler = new SubmitMockExamAnswerCommandHandler(db, sttMock.Object);

        // 1. Cloze rejects TEXT in MF-02
        var clozeTextAttempt = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
            sessionId, env.Student.Id, env.ClozeQ.Id, null, null, null, 15,
            DirectTranscript: "1 routine 2 focus", InputModality: "TEXT"), CancellationToken.None);
        clozeTextAttempt.IsSuccess.Should().BeFalse();
        clozeTextAttempt.Error.Should().StartWith("VOICE_ONLY_MODE:");

        // 2. Cloze accepts VOICE via RAM STT
        foreach (var blank in env.ClozeQ.Items)
        {
            var bytes = new byte[512];
            "OggS"u8.CopyTo(bytes);
            await using var clozeAudio = new MemoryStream(bytes);
            var spoken = blank.OrderIndex == 4 ? "wrongword" : blank.ExpectedAnswer;
            var clozeVoice = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
                sessionId, env.Student.Id, env.ClozeQ.Id, clozeAudio, $"cloze-{spoken}.ogg", "audio/ogg", 30, QuestionItemId: blank.Id, InputModality: "VOICE"), CancellationToken.None);
            clozeVoice.IsSuccess.Should().BeTrue(clozeVoice.Error);
            clozeVoice.Value!.InputModality.Should().Be("VOICE");
        }

        var early = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
            sessionId, env.Student.Id, env.WritingQ.Id, null, null, null, 10,
            DirectTranscript: "Too early", InputModality: "TEXT"), default);
        early.Error.Should().Contain("chưa bắt đầu");
        var timedSession = await db.MockExamSessions.SingleAsync(s => s.Id == sessionId);
        timedSession.StartedAt = timedSession.StartedAt.AddMinutes(-7);
        timedSession.ExpiresAt = timedSession.ExpiresAt.AddMinutes(-7);
        await db.SaveChangesAsync();
        var late = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
            sessionId, env.Student.Id, env.ClozeQ.Id, null, null, null, 15, QuestionItemId: env.ClozeQ.Items.First().Id, InputModality: "VOICE"), default);
        late.Error.Should().Contain("hết giờ");

        // 3. Part 2.1 Reading rejects missing QuestionItemId and rejects TEXT
        var missingItem = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
            sessionId, env.Student.Id, env.ReadingQ.Id, null, null, null, 10,
            DirectTranscript: "Reading answer", InputModality: "TEXT"), CancellationToken.None);
        missingItem.IsSuccess.Should().BeFalse();
        missingItem.Error.Should().Contain("INVALID_QUESTION_ITEM");

        var firstReadingItem = env.ReadingQ.Items.OrderBy(i => i.OrderIndex).First();
        var readingTextAttempt = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
            sessionId, env.Student.Id, env.ReadingQ.Id, null, null, null, 10,
            DirectTranscript: "Reading answer", QuestionItemId: firstReadingItem.Id, InputModality: "TEXT"), CancellationToken.None);
        readingTextAttempt.IsSuccess.Should().BeFalse();
        readingTextAttempt.Error.Should().StartWith("VOICE_ONLY_MODE:");

        // Submit all 3 Reading items + 5 Listening items via VOICE RAM STT
        foreach (var item in env.ReadingQ.Items.OrderBy(i => i.OrderIndex))
        {
            await using var itemAudio = new MemoryStream(Encoding.UTF8.GetBytes($"reading-{item.OrderIndex}"));
            var itemRes = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
                sessionId, env.Student.Id, env.ReadingQ.Id, itemAudio, $"reading_{item.OrderIndex}.webm", "audio/webm", 20,
                QuestionItemId: item.Id, InputModality: "VOICE"), CancellationToken.None);
            itemRes.IsSuccess.Should().BeTrue(itemRes.Error);
            itemRes.Value!.QuestionItemId.Should().Be(item.Id);
            itemRes.Value.InputModality.Should().Be("VOICE");
        }

        foreach (var item in env.ListeningQ.Items.OrderBy(i => i.OrderIndex))
        {
            await using var itemAudio = new MemoryStream(Encoding.UTF8.GetBytes($"listening-{item.OrderIndex}"));
            var itemRes = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
                sessionId, env.Student.Id, env.ListeningQ.Id, itemAudio, $"listening_{item.OrderIndex}.webm", "audio/webm", 20,
                QuestionItemId: item.Id, InputModality: "VOICE"), CancellationToken.None);
            itemRes.IsSuccess.Should().BeTrue(itemRes.Error);
        }

        // 4. Part 3 Writing rejects VOICE and accepts TEXT essay without audio (bypassing Voice-First Gate)
        timedSession.StartedAt = timedSession.StartedAt.AddMinutes(-7);
        timedSession.ExpiresAt = timedSession.ExpiresAt.AddMinutes(-7);
        await db.SaveChangesAsync();
        var writingVoiceAttempt = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
            sessionId, env.Student.Id, env.WritingQ.Id, null, null, null, 60,
            DirectTranscript: "Online tools offer flexibility.", InputModality: "VOICE"), CancellationToken.None);
        writingVoiceAttempt.IsSuccess.Should().BeFalse();
        writingVoiceAttempt.Error.Should().Contain("INVALID_INPUT_MODALITY");

        var writingTextRes = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
            sessionId, env.Student.Id, env.WritingQ.Id, null, null, null, 180,
            DirectTranscript: "Online learning tools provide flexible access to authentic listening practice. However, relying only on screens can reduce face-to-face communication.",
            InputModality: "TEXT"), CancellationToken.None);
        writingTextRes.IsSuccess.Should().BeTrue(writingTextRes.Error);
        writingTextRes.Value!.InputModality.Should().Be("TEXT");

        // STT called 5 (Cloze) + 3 (Reading) + 5 (Listening) = 13 times; 0 times for Writing
        sttMock.Verify(x => x.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Exactly(13));

        // 5. Submit Session:
        // Slot 1 (Cloze, MaxPoints=2.00): 4/5 = 8.00/10 -> Earned = 1.60
        // Slot 2 (Reading, MaxPoints=2.50, weights [1, 2, 1]): scores [10, 5, 10] -> weighted = (10+10+10)/4 = 7.50/10 -> Earned = 1.88 (1.875 rounded AwayFromZero)
        // Slot 3 (Listening, MaxPoints=2.50, weights [1,1,1,1,1]): all 8.00/10 -> Earned = 2.00
        // Slot 4 (Writing, MaxPoints=3.00): 9.00/10 -> Earned = 2.70
        // TotalScore = 1.60 + 1.88 + 2.00 + 2.70 = 8.18
        var capturedRequests = new List<AiGradingRequest>();
        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(x => x.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Callback<AiGradingRequest, CancellationToken>((req, _) => capturedRequests.Add(req))
            .ReturnsAsync((AiGradingRequest req, CancellationToken _) =>
            {
                if (req.QuestionArchetype == QuestionArchetype.TextWriting)
                {
                    req.GradingMode.Should().Be(SlotGradingMode.TextRubric);
                    return new AiGradingResult
                    {
                        Score = 9.00m,
                        ConfidenceScore = 0.96m,
                        Feedback = "Well-structured two-paragraph essay.",
                        Details = env.WritingQ.Rubric.Criteria.Select(c => new GradingDetailDto { CriterionId = c.Id.ToString(), Score = 2.25m, Comment = "Good" }).ToList()
                    };
                }

                if (req.Transcript.Contains("reading_2", StringComparison.OrdinalIgnoreCase))
                {
                    return new AiGradingResult
                    {
                        Score = 5.00m,
                        ConfidenceScore = 0.90m,
                        Feedback = "Partial reading answer.",
                        Details = env.ReadingQ.Rubric.Criteria.Select(c => new GradingDetailDto { CriterionId = c.Id.ToString(), Score = 1.25m, Comment = "Partial" }).ToList()
                    };
                }

                if (req.Transcript.Contains("reading_", StringComparison.OrdinalIgnoreCase))
                {
                    return new AiGradingResult
                    {
                        Score = 10.00m,
                        ConfidenceScore = 0.98m,
                        Feedback = "Accurate reading answer.",
                        Details = env.ReadingQ.Rubric.Criteria.Select(c => new GradingDetailDto { CriterionId = c.Id.ToString(), Score = 2.50m, Comment = "Accurate" }).ToList()
                    };
                }

                return new AiGradingResult
                {
                    Score = 8.00m,
                    ConfidenceScore = 0.93m,
                    Feedback = "Clear listening answer.",
                    Details = env.ListeningQ.Rubric.Criteria.Select(c => new GradingDetailDto { CriterionId = c.Id.ToString(), Score = 2.00m, Comment = "Clear" }).ToList()
                };
            });

        var submitSessionRes = await new SubmitMockExamSessionCommandHandler(db, aiMock.Object, storageMock.Object)
            .Handle(new SubmitMockExamSessionCommand(sessionId, env.Student.Id), CancellationToken.None);

        submitSessionRes.IsSuccess.Should().BeTrue(submitSessionRes.Error);
        var scorecard = submitSessionRes.Value!;
        scorecard.TotalScore.Should().Be(8.18m);
        scorecard.Classification.Should().Be("Giỏi");
        scorecard.TotalQuestions.Should().Be(14);
        scorecard.AnsweredQuestions.Should().Be(14);
        scorecard.SectionBreakdowns.Should().NotBeNull().And.HaveCount(3);

        scorecard.SectionBreakdowns![0].EarnedPoints.Should().Be(1.60m);
        scorecard.SectionBreakdowns[0].Slots[0].RawScore10.Should().Be(8.00m);
        scorecard.SectionBreakdowns[1].Slots[0].RawScore10.Should().Be(7.50m);
        scorecard.SectionBreakdowns[1].Slots[0].EarnedPoints.Should().Be(1.88m);
        scorecard.SectionBreakdowns[1].Slots[1].RawScore10.Should().Be(8.00m);
        scorecard.SectionBreakdowns[1].Slots[1].EarnedPoints.Should().Be(2.00m);
        scorecard.SectionBreakdowns[2].Slots[0].EarnedPoints.Should().Be(2.70m);

        // Cloze was graded deterministically (NOT sent to LLM): 3 Reading + 5 Listening + 1 Writing = 9 LLM calls
        capturedRequests.Should().HaveCount(9);
        capturedRequests.Should().Contain(r => r.QuestionContent.Contains("[NGỮ LIỆU CÂU HỎI GỐC]") && r.SampleAnswer.Contains("[ĐÁP ÁN CHUẨN CÂU HỎI CON #1]"));

        // GetMockExamSessionDetail returns matching SectionBreakdowns & Sections
        var detailRes = await new GetMockExamSessionDetailQueryHandler(db, aiMock.Object, storageMock.Object)
            .Handle(new GetMockExamSessionDetailQuery(sessionId, env.Student.Id), CancellationToken.None);
        detailRes.IsSuccess.Should().BeTrue(detailRes.Error);
        detailRes.Value!.TotalScore.Should().Be(8.18m);
        detailRes.Value.SectionBreakdowns.Should().HaveCount(3);
        detailRes.Value.Sections.Should().HaveCount(3);
        detailRes.Value.Sections![1].Slots[1].AudioPreviewUrl.Should().StartWith("https://presigned.local/");

        storageMock.Verify(x => x.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>()), Times.Never);
    }

    [Fact]
    public async Task MockExamsController_MapsM4ErrorCodesAndPassesQuestionItemAndModality()
    {
        var senderMock = new Mock<ISender>();
        var studentId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var questionId = Guid.NewGuid();
        var itemId = Guid.NewGuid();

        var controller = new MockExamsController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, studentId.ToString()),
                        new Claim(ClaimTypes.Role, UserRole.Student)
                    ], "TestAuth"))
                }
            }
        };

        senderMock.Setup(s => s.Send(It.IsAny<StartMockExamCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<StartMockExamResponse>.Failure(
                "CONFLICT: MOCK_BANK_INSUFFICIENT: Thiếu câu hỏi cho Slot #1."));

        var conflictResult = (await controller.StartSession(new StartMockExamRequest(Guid.NewGuid())))
            .Should().BeOfType<ConflictObjectResult>().Subject;
        conflictResult.StatusCode.Should().Be(409);
        conflictResult.Value.Should().BeOfType<ProblemDetails>().Subject.Extensions["errorCode"]
            .Should().Be("MOCK_BANK_INSUFFICIENT");

        senderMock.Setup(s => s.Send(It.IsAny<StartMockExamCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<StartMockExamResponse>.Failure(
                "UNPROCESSABLE: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK: Cấm Part 4."));

        var part4Result = (await controller.StartSession(new StartMockExamRequest(Guid.NewGuid())))
            .Should().BeOfType<UnprocessableEntityObjectResult>().Subject;
        part4Result.StatusCode.Should().Be(422);
        part4Result.Value.Should().BeOfType<ProblemDetails>().Subject.Extensions["errorCode"]
            .Should().Be("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");

        SubmitMockExamAnswerCommand? capturedCmd = null;
        senderMock.Setup(s => s.Send(It.IsAny<SubmitMockExamAnswerCommand>(), It.IsAny<CancellationToken>()))
            .Callback<IRequest<Result<SubmitMockExamAnswerResponse>>, CancellationToken>((req, _) =>
                capturedCmd = (SubmitMockExamAnswerCommand)req)
            .ReturnsAsync(Result<SubmitMockExamAnswerResponse>.Success(new SubmitMockExamAnswerResponse(
                Guid.NewGuid(), questionId, "Essay text", "answered", DateTime.UtcNow,
                QuestionItemId: itemId, InputModality: "TEXT")));

        var ok = (await controller.SubmitAnswer(sessionId, new SubmitMockExamAnswerFormRequest
        {
            QuestionId = questionId,
            QuestionItemId = itemId,
            InputModality = "TEXT",
            Transcript = "Essay text",
            TimeTakenSeconds = 45
        })).Should().BeOfType<OkObjectResult>().Subject;

        ok.StatusCode.Should().Be(200);
        capturedCmd.Should().NotBeNull();
        capturedCmd!.QuestionItemId.Should().Be(itemId);
        capturedCmd.InputModality.Should().Be("TEXT");
    }
}
