using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.MockExams.Commands.StartMockExam;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamAnswer;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamSession;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamSessionDetail;
using OralExamination.Application.Features.MockExams.Queries.ResumeMockExamSession;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class MockExamTwoTierPostgresTests(PostgresFixture fixture)
{
    private static readonly TimeProvider Clock = TimeProvider.System;

    [Fact]
    public async Task TwoTierEnglishMock_FullFlowOnPostgres16_PersistsItemsModalitiesAndNormalizedScore()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        Guid courseId;
        Guid studentId;
        Guid clozeQId;
        Guid readingQId;
        Guid listeningQId;
        Guid writingQId;
        List<Guid> readingItemIds = [];
        List<Guid> listeningItemIds = [];
        List<Guid> criterionIds = [];

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var head = new User
            {
                Id = Guid.NewGuid(),
                Email = $"head.mock.{Guid.NewGuid():N}@fpt.edu.vn",
                FullName = "Head Mock PG16",
                Role = UserRole.DepartmentHead,
                IsActive = true
            };
            var program = new AcademicProgram
            {
                Id = Guid.NewGuid(),
                Code = "ENT",
                Name = "English Program",
                DepartmentHeadUserId = head.Id,
                IsActive = true
            };
            var course = new Course
            {
                Id = Guid.NewGuid(),
                Code = "ENT403",
                Name = "English 4 PG16",
                SemesterId = academic.Course.SemesterId,
                AcademicProgramId = program.Id,
                DepartmentHeadUserId = head.Id,
                MaxMockExamsPerDay = 3,
                ExamInputMode = ExamInputMode.VoiceOnly,
                IsActive = true
            };
            var courseClass = new Class
            {
                CourseId = course.Id,
                SemesterId = course.SemesterId,
                Code = "ENT" + Guid.NewGuid().ToString("N")[..6],
                Name = "ENT Class",
                IsActive = true
            };
            var enrollment = new ClassEnrollment
            {
                Class = courseClass,
                StudentId = academic.Student.Id,
                Status = "enrolled"
            };
            var rubric = new Rubric
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                Name = "ENT 10.0 Rubric",
                TotalMaxScore = 10.00m,
                IsActive = true,
                Criteria =
                [
                    new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Task", MaxScore = 5.00m, Weight = 0.50m, OrderIndex = 1 },
                    new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Language", MaxScore = 5.00m, Weight = 0.50m, OrderIndex = 2 }
                ]
            };

            var clozeType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Part 1 Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var readingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READING_MULTI_ORAL", Name = "Part 2.1 Reading", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 2, IsActive = true, CreatedBy = head.Id };
            var listeningType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "LISTENING_SPEAKING", Name = "Part 2.2 Listening", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 3, IsActive = true, CreatedBy = head.Id };
            var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ENGLISH_WRITING", Name = "Part 3 Writing", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 4, IsActive = true, CreatedBy = head.Id };

            var structure = new ExamStructure
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                CreatedBy = head.Id,
                Name = "PG16 ENT403 2-Tier Mock",
                StructureKind = ExamStructureKind.Mock,
                TotalQuestions = 4,
                DurationMinutes = 20,
                BloomDistribution = "{}",
                IsActive = true
            };
            var sec1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1: Cloze", DurationMinutes = 6 };
            var sec2 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 2, Title = "Part 2: Reading & Listening", DurationMinutes = 7 };
            var sec3 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 3, Title = "Part 3: Writing", DurationMinutes = 7 };
            sec1.Slots.Add(new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec1.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = clozeType.Id, Difficulty = QuestionDifficulty.Easy, MaxPoints = 2.00m, MinSubItems = 5, MaxSubItems = 5, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.AudioNativeRubric });
            sec2.Slots.Add(new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec2.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 2, QuestionTypeId = readingType.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 2.00m, MinSubItems = 3, MaxSubItems = 3, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.AudioNativeRubric });
            sec2.Slots.Add(new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec2.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 3, QuestionTypeId = listeningType.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 2.50m, MinSubItems = 5, MaxSubItems = 5, MaxAudioPlays = 2, AllowNotepad = true, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.AudioNativeRubric });
            sec3.Slots.Add(new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec3.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 4, QuestionTypeId = writingType.Id, Difficulty = QuestionDifficulty.Hard, MaxPoints = 3.50m, MinSubItems = 0, MaxSubItems = 0, InputMode = ExamInputMode.VoiceWithTranscriptEdit, TranscriptBufferSeconds = 60, GradingMode = SlotGradingMode.TextRubric });
            structure.Sections.Add(sec1);
            structure.Sections.Add(sec2);
            structure.Sections.Add(sec3);

            var clozeQ = new PracticeQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                QuestionTypeId = clozeType.Id,
                RubricId = rubric.Id,
                Title = "PG16 Cloze",
                Content = "Passage (1)-(5).",
                SampleAnswer = "[Key: (1) routine, (2) focus, (3) share, (4) stress, (5) progress] Full key.",
                Difficulty = QuestionDifficulty.Easy,
                BloomLevel = BloomLevel.Understand,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true,
                Items =
                [
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "B1", ExpectedAnswer = "routine" },
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "B2", ExpectedAnswer = "focus" },
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 3, PromptText = "B3", ExpectedAnswer = "share" },
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 4, PromptText = "B4", ExpectedAnswer = "stress" },
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 5, PromptText = "B5", ExpectedAnswer = "progress" }
                ]
            };

            var readingQ = new PracticeQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                QuestionTypeId = readingType.Id,
                RubricId = rubric.Id,
                Title = "PG16 Reading",
                Content = "Academic reading passage.",
                SampleAnswer = "Reading summary.",
                Difficulty = QuestionDifficulty.Medium,
                BloomLevel = BloomLevel.Apply,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true,
                Items =
                [
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "R1?", ExpectedAnswer = "Ans 1" },
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "R2?", ExpectedAnswer = "Ans 2" },
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 3, PromptText = "R3?", ExpectedAnswer = "Ans 3" }
                ]
            };

            var listeningQ = new PracticeQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                QuestionTypeId = listeningType.Id,
                RubricId = rubric.Id,
                Title = "PG16 Listening",
                Content = "Listen and answer 5 items.",
                SampleAnswer = "Listening transcript of at least fifty characters for validation.",
                AudioObjectKey = $"exam-media/questions/{course.Id:D}/0123456789abcdef0123456789abcdef.mp3",
                Difficulty = QuestionDifficulty.Medium,
                BloomLevel = BloomLevel.Apply,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true,
                Items =
                [
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "L1?", ExpectedAnswer = "Ans 1" },
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "L2?", ExpectedAnswer = "Ans 2" },
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 3, PromptText = "L3?", ExpectedAnswer = "Ans 3" },
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 4, PromptText = "L4?", ExpectedAnswer = "Ans 4" },
                    new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 5, PromptText = "L5?", ExpectedAnswer = "Ans 5" }
                ]
            };

            var writingQ = new PracticeQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                QuestionTypeId = writingType.Id,
                RubricId = rubric.Id,
                Title = "PG16 Writing",
                Content = "Write two paragraphs.",
                SampleAnswer = new string('W', 100),
                Difficulty = QuestionDifficulty.Hard,
                BloomLevel = BloomLevel.Analyze,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };

            seed.Users.Add(head);
            seed.AcademicPrograms.Add(program);
            seed.Courses.Add(course);
            seed.Classes.Add(courseClass);
            seed.ClassEnrollments.Add(enrollment);
            seed.Rubrics.Add(rubric);
            seed.CourseQuestionTypes.AddRange(clozeType, readingType, listeningType, writingType);
            seed.ExamStructures.Add(structure);
            seed.PracticeQuestions.AddRange(clozeQ, readingQ, listeningQ, writingQ);
            await seed.SaveChangesAsync();

            courseId = course.Id;
            studentId = academic.Student.Id;
            clozeQId = clozeQ.Id;
            readingQId = readingQ.Id;
            listeningQId = listeningQ.Id;
            writingQId = writingQ.Id;
            readingItemIds = readingQ.Items.OrderBy(i => i.OrderIndex).Select(i => i.Id).ToList();
            listeningItemIds = listeningQ.Items.OrderBy(i => i.OrderIndex).Select(i => i.Id).ToList();
            criterionIds = rubric.Criteria.Select(c => c.Id).ToList();
        }

        var storageStub = new StubStorageService();

        Guid sessionId;
        await using (var startCtx = database.CreateContext())
        {
            var startRes = await new StartMockExamCommandHandler(startCtx, Clock, storageStub)
                .Handle(new StartMockExamCommand(courseId, studentId, false), CancellationToken.None);
            startRes.IsSuccess.Should().BeTrue(startRes.Error);
            sessionId = startRes.Value!.SessionId;
            startRes.Value.Sections.Should().HaveCount(3);
            startRes.Value.Sections![1].Slots[1].AudioPreviewUrl.Should().StartWith("https://r2.private/");
        }

        var sttStub = new StubSttService();
        await using (var submitAnswerCtx = database.CreateContext())
        {
            var answerHandler = new SubmitMockExamAnswerCommandHandler(submitAnswerCtx, sttStub);

            var blanks = await submitAnswerCtx.MockExamAnswers.AsNoTracking()
                .Where(a => a.SessionId == sessionId && a.QuestionId == clozeQId)
                .Select(a => a.QuestionItemId).ToListAsync();
            blanks.Should().HaveCount(5);
            foreach (var blank in blanks)
            {
                var item = await submitAnswerCtx.PracticeQuestionItems.AsNoTracking().SingleAsync(i => i.Id == blank);
                var bytes = new byte[512];
                "OggS"u8.CopyTo(bytes);
                await using var clip = new MemoryStream(bytes);
                var answer = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
                    sessionId, studentId, clozeQId, clip, $"cloze-{item.ExpectedAnswer}.ogg", "audio/ogg", 30,
                    QuestionItemId: blank, InputModality: "VOICE"), CancellationToken.None);
                answer.IsSuccess.Should().BeTrue(answer.Error);
            }
            var advance = new OralExamination.Application.Features.AdvanceExamPartHandler(
                submitAnswerCtx, new OralExamination.Infrastructure.Services.InClassShiftSecurityMonitor());
            var first = await advance.Handle(new(sessionId, studentId, 1, false), CancellationToken.None);
            first.IsSuccess.Should().BeTrue(first.Error);
            foreach (var itemId in readingItemIds)
            {
                await using var rAudio = new MemoryStream(Encoding.UTF8.GetBytes($"r-{itemId}"));
                (await answerHandler.Handle(new SubmitMockExamAnswerCommand(
                    sessionId, studentId, readingQId, rAudio, $"r_{itemId}.webm", "audio/webm", 20, QuestionItemId: itemId, InputModality: "VOICE"), CancellationToken.None))
                    .IsSuccess.Should().BeTrue();
            }

            foreach (var itemId in listeningItemIds)
            {
                await using var lAudio = new MemoryStream(Encoding.UTF8.GetBytes($"l-{itemId}"));
                (await answerHandler.Handle(new SubmitMockExamAnswerCommand(
                    sessionId, studentId, listeningQId, lAudio, $"l_{itemId}.webm", "audio/webm", 20, QuestionItemId: itemId, InputModality: "VOICE"), CancellationToken.None))
                    .IsSuccess.Should().BeTrue();
            }

            var second = await advance.Handle(new(sessionId, studentId, 2, false), CancellationToken.None);
            second.IsSuccess.Should().BeTrue(second.Error);
            (await answerHandler.Handle(new SubmitMockExamAnswerCommand(
                sessionId, studentId, writingQId, null, null, null, 120,
                DirectTranscript: "Online learning tools provide great flexibility. However, excessive screen time can reduce live interaction.",
                InputModality: "TEXT"), CancellationToken.None))
                .IsSuccess.Should().BeTrue();
        }

        await using (var resumeCtx = database.CreateContext())
        {
            var resumeRes = await new ResumeMockExamSessionQueryHandler(resumeCtx, storageStub)
                .Handle(new ResumeMockExamSessionQuery(sessionId, studentId), CancellationToken.None);
            resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);
            resumeRes.Value!.Answers.Should().HaveCount(14);
            resumeRes.Value.Sections.Should().HaveCount(3);
        }

        var aiStub = new StubAiGradingService(criterionIds, 10.00m, null);
        await using (var submitSessionCtx = database.CreateContext())
        {
            var submitRes = await new SubmitMockExamSessionCommandHandler(submitSessionCtx, aiStub, storageStub)
                .Handle(new SubmitMockExamSessionCommand(sessionId, studentId), CancellationToken.None);
            submitRes.IsSuccess.Should().BeTrue(submitRes.Error);
            submitRes.Value!.TotalScore.Should().Be(10.00m);
            submitRes.Value.SectionBreakdowns.Should().HaveCount(3);
        }

        await using (var verifyCtx = database.CreateContext())
        {
            var dbAnswers = await verifyCtx.MockExamAnswers
                .AsNoTracking()
                .Where(a => a.SessionId == sessionId)
                .ToListAsync();
            dbAnswers.Should().HaveCount(14);
            dbAnswers.Count(a => a.InputModality == "VOICE").Should().Be(13);
            dbAnswers.Count(a => a.InputModality == "TEXT").Should().Be(1);
            dbAnswers.Count(a => a.QuestionItemId.HasValue).Should().Be(13);

            var detailRes = await new GetMockExamSessionDetailQueryHandler(verifyCtx, aiStub, storageStub)
                .Handle(new GetMockExamSessionDetailQuery(sessionId, studentId), CancellationToken.None);
            detailRes.IsSuccess.Should().BeTrue(detailRes.Error);
            detailRes.Value!.TotalScore.Should().Be(10.00m);
            detailRes.Value.SectionBreakdowns.Should().HaveCount(3);
            detailRes.Value.Sections.Should().HaveCount(3);
        }

        storageStub.UploadCalls.Should().Be(0);
    }

    [Fact]
    public async Task InsufficientTwoTierEnglishBank_Returns409AndDoesNotConsumeQuotaOnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        Guid courseId;
        Guid studentId;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var head = new User { Id = Guid.NewGuid(), Email = $"head.insuff.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "ENT303", Name = "English 3", SemesterId = academic.Course.SemesterId, AcademicProgramId = program.Id, DepartmentHeadUserId = head.Id, MaxMockExamsPerDay = 3, IsActive = true };
            var courseClass = new Class { CourseId = course.Id, SemesterId = course.SemesterId, Code = "ENT303_" + Guid.NewGuid().ToString("N")[..4], Name = "ENT Class", IsActive = true };
            var enrollment = new ClassEnrollment { Class = courseClass, StudentId = academic.Student.Id, Status = "enrolled" };
            var clozeType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Part 1 Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Empty Bank Struct", StructureKind = ExamStructureKind.Mock, TotalQuestions = 1, DurationMinutes = 10, BloomDistribution = "{}", IsActive = true };
            var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 10 };
            sec.Slots.Add(new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = clozeType.Id, Difficulty = QuestionDifficulty.Easy, MaxPoints = 10.00m, MinSubItems = 5, MaxSubItems = 5, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.AudioNativeRubric });
            structure.Sections.Add(sec);

            seed.Users.Add(head);
            seed.AcademicPrograms.Add(program);
            seed.Courses.Add(course);
            seed.Classes.Add(courseClass);
            seed.ClassEnrollments.Add(enrollment);
            seed.CourseQuestionTypes.Add(clozeType);
            seed.ExamStructures.Add(structure);
            await seed.SaveChangesAsync();

            courseId = course.Id;
            studentId = academic.Student.Id;
        }

        await using var ctx = database.CreateContext();
        var res = await new StartMockExamCommandHandler(ctx, Clock)
            .Handle(new StartMockExamCommand(courseId, studentId, false), CancellationToken.None);

        res.IsSuccess.Should().BeFalse();
        res.Error.Should().StartWith("CONFLICT: MOCK_BANK_INSUFFICIENT:");
        (await ctx.MockExamQuotas.AnyAsync(q => q.CourseId == courseId)).Should().BeFalse();
        (await ctx.MockExamSessions.AnyAsync(s => s.CourseId == courseId)).Should().BeFalse();
    }

    [Fact]
    public async Task SeFollowUpAnswers_WorkCleanlyWithFilteredUniqueIndexOnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        Guid courseId;
        Guid studentId;
        Guid questionId;
        Guid[] critIds;

        await using (var seed = database.CreateContext())
        {
            var data = await MockExamQuotaPostgresTests.SeedAsync(seed);
            data.Course.MaxMockExamsPerDay = 3;
            await seed.SaveChangesAsync();
            courseId = data.Course.Id;
            studentId = data.Student.Id;
            questionId = await seed.PracticeQuestions.Where(q => q.CourseId == courseId).Select(q => q.Id).SingleAsync();
            critIds = await seed.RubricCriteria.Where(c => c.RubricId == data.Rubric.Id).Select(c => c.Id).ToArrayAsync();
        }

        Guid sessionId;
        await using (var startCtx = database.CreateContext())
        {
            var startRes = await new StartMockExamCommandHandler(startCtx, Clock)
                .Handle(new StartMockExamCommand(courseId, studentId, HasFollowUp: true), CancellationToken.None);
            startRes.IsSuccess.Should().BeTrue(startRes.Error);
            sessionId = startRes.Value!.SessionId;
        }

        var sttStub = new StubSttService();
        var aiStub = new StubAiGradingService(critIds, 6.0m, "Can you give an example of rollback on PostgreSQL?");

        Guid? followUpAnswerId;
        await using (var mainCtx = database.CreateContext())
        {
            var answerHandler = new SubmitMockExamAnswerCommandHandler(mainCtx, sttStub, aiStub);
            await using var mainAudio = new MemoryStream(Encoding.UTF8.GetBytes("se-main"));
            var mainRes = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
                sessionId, studentId, questionId, mainAudio, "se_main.webm", "audio/webm", 30), CancellationToken.None);
            mainRes.IsSuccess.Should().BeTrue(mainRes.Error);
            mainRes.Value!.NeedsFollowUp.Should().BeTrue();
            followUpAnswerId = mainRes.Value.FollowUpAnswerId;
            followUpAnswerId.Should().NotBeNull();
        }

        await using (var fuCtx = database.CreateContext())
        {
            var answerHandler = new SubmitMockExamAnswerCommandHandler(fuCtx, sttStub, aiStub);
            await using var fuAudio = new MemoryStream(Encoding.UTF8.GetBytes("se-fu"));
            var fuRes = await answerHandler.Handle(new SubmitMockExamAnswerCommand(
                sessionId, studentId, questionId, fuAudio, "se_fu.webm", "audio/webm", 25, AnswerId: followUpAnswerId), CancellationToken.None);
            fuRes.IsSuccess.Should().BeTrue(fuRes.Error);
            fuRes.Value!.IsFollowUp.Should().BeTrue();
        }

        await using (var submitCtx = database.CreateContext())
        {
            var submitRes = await new SubmitMockExamSessionCommandHandler(submitCtx, aiStub)
                .Handle(new SubmitMockExamSessionCommand(sessionId, studentId), CancellationToken.None);
            submitRes.IsSuccess.Should().BeTrue(submitRes.Error);
            submitRes.Value!.TotalScore.Should().BeGreaterThanOrEqualTo(6.0m);
        }
    }

    private sealed class FixedClock(DateTimeOffset utc) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utc;
    }

    private sealed class StubStorageService : IStorageService
    {
        public int UploadCalls { get; private set; }

        public Task<string> UploadFileAsync(Stream fileStream, string objectKey, string contentType)
        {
            UploadCalls++;
            return Task.FromResult(objectKey);
        }

        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(string objectKey, string contentType, TimeSpan expiresIn, CancellationToken cancellationToken = default)
        {
            UploadCalls++;
            return Task.FromResult(new StoragePresignedUploadResult($"https://r2.private/upload/{objectKey}", objectKey, DateTime.UtcNow.Add(expiresIn), new Dictionary<string, string>()));
        }

        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(string objectKey, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StoragePresignedDownloadResult($"https://r2.private/{objectKey}", objectKey, DateTime.UtcNow.Add(expiresIn)));

        public Task<StorageObjectMetadata?> GetObjectMetadataAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult<StorageObjectMetadata?>(null);

        public Task<bool> ObjectExistsAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult(true);

        public Task<bool> VerifySha256Async(string objectKey, string expectedSha256Hex, CancellationToken cancellationToken = default) =>
            Task.FromResult(true);
    }

    private sealed class StubSttService : ISpeechToTextService
    {
        public Task<string> TranscribeAudioAsync(Stream audioStream, string fileName, CancellationToken cancellationToken = default) =>
            Task.FromResult("Atomicity guarantees all-or-nothing execution.");

        public Task<SpeechTranscriptionResult> TranscribeDetailedAsync(Stream audioStream, string fileName, string? vocabularyHint = null, CancellationToken cancellationToken = default)
        {
            var text = fileName.Contains("cloze", StringComparison.OrdinalIgnoreCase)
                ? Path.GetFileNameWithoutExtension(fileName)["cloze-".Length..]
                : fileName.StartsWith("se_", StringComparison.OrdinalIgnoreCase)
                    ? "Atomicity guarantees all-or-nothing execution."
                    : $"Voice answer {fileName}";
            return Task.FromResult(
                new SpeechTranscriptionResult(text, text, "CloudflareWhisper", false, null, 0.96));
        }

        public string NormalizeTranscript(string? rawTranscript) => rawTranscript ?? string.Empty;
    }

    private sealed class StubAiGradingService(
        IReadOnlyList<Guid> criterionIds,
        decimal score,
        string? followUpPrompt) : IAiGradingService
    {
        public Task<AiGradingResult> GradeAnswerAsync(AiGradingRequest request, CancellationToken cancellationToken = default)
        {
            var perCriterion = criterionIds.Count > 0 ? Math.Round(score / criterionIds.Count, 2, MidpointRounding.AwayFromZero) : score;
            return Task.FromResult(new AiGradingResult
            {
                Score = score,
                ConfidenceScore = 0.96m,
                Feedback = "Graded successfully",
                FollowUpPrompt = followUpPrompt,
                Details = criterionIds.Select(id => new GradingDetailDto
                {
                    CriterionId = id.ToString(),
                    Score = perCriterion,
                    Comment = "Good"
                }).ToList()
            });
        }

        public Task<bool> CheckHealthAsync(CancellationToken cancellationToken = default) =>
            Task.FromResult(true);
    }
}
