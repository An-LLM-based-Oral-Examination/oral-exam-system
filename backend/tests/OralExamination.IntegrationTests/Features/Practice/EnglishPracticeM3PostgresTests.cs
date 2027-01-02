using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.API.Hubs;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Commands.NextQuestion;
using OralExamination.Application.Features.Practice.Commands.StartPracticeSession;
using OralExamination.Application.Features.Practice.Commands.SubmitPracticeAnswer;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Application.Features.Practice.Queries.GetPracticeSession;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Features.Practice;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class EnglishPracticeM3PostgresTests(PostgresFixture fixture)
{
    private sealed class StubStorageService(string expectedKey, string downloadUrl) : IStorageService
    {
        public Task<string> UploadFileAsync(Stream fileStream, string objectKey, string contentType) =>
            throw new NotSupportedException("Zero-R2 for student submissions.");

        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(string objectKey, string contentType, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(string objectKey, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StoragePresignedDownloadResult(
                string.Equals(objectKey, expectedKey, StringComparison.Ordinal) ? downloadUrl : $"https://r2.private/{objectKey}",
                objectKey,
                DateTime.UtcNow.Add(expiresIn)));

        public Task<StorageObjectMetadata?> GetObjectMetadataAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult<StorageObjectMetadata?>(null);

        public Task<bool> ObjectExistsAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult(false);

        public Task<bool> VerifySha256Async(string objectKey, string expectedSha256Hex, CancellationToken cancellationToken = default) =>
            Task.FromResult(false);
    }

    private sealed class StubQueueChannel : IGradingQueueChannel
    {
        public List<GradingTask> Enqueued { get; } = [];
        public int Count => Enqueued.Count;
        public int Capacity => 1000;

        public ValueTask EnqueueAsync(GradingTask task, CancellationToken cancellationToken = default)
        {
            Enqueued.Add(task);
            return ValueTask.CompletedTask;
        }

        public IAsyncEnumerable<GradingTask> ReadAllAsync(CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
    }

    private sealed class StubAiGradingService : IAiGradingService
    {
        public Task<AiGradingResult> GradeAnswerAsync(AiGradingRequest request, CancellationToken cancellationToken)
        {
            var isItem2 = request.QuestionContent.Contains("Which room?", StringComparison.Ordinal);
            var score = isItem2 ? 8.0m : 4.0m; // weighted avg = (4*1 + 8*3)/4 = 7.0!
            return Task.FromResult(new AiGradingResult
            {
                Score = score,
                ConfidenceScore = 0.92m,
                Feedback = "Graded",
                CotTrace = "PG",
                Details = request.Criteria.Select(c => new GradingDetailDto
                {
                    CriterionId = c.Id,
                    Score = score / request.Criteria.Count,
                    Comment = "OK"
                }).ToList()
            });
        }
    }

    private sealed class NoOpPracticeClient : IPracticeClient
    {
        public Task ReceiveGradingResult(PracticeAnswerDetailDto result) => Task.CompletedTask;
        public Task InClassSubmissionGraded(object payload) => Task.CompletedTask;
        public Task InClassShiftGradesFinalized(object payload) => Task.CompletedTask;
        public Task ReceiveGradingError(Guid answerId, string error) => Task.CompletedTask;
    }

    private sealed class NoOpPracticeHubContext : IHubContext<PracticeHub, IPracticeClient>
    {
        private sealed class ClientsProxy : IHubClients<IPracticeClient>
        {
            private readonly IPracticeClient _client = new NoOpPracticeClient();
            public IPracticeClient All => _client;
            public IPracticeClient AllExcept(IReadOnlyList<string> excludedConnectionIds) => _client;
            public IPracticeClient Client(string connectionId) => _client;
            public IPracticeClient Clients(IReadOnlyList<string> connectionIds) => _client;
            public IPracticeClient Group(string groupName) => _client;
            public IPracticeClient GroupExcept(string groupName, IReadOnlyList<string> excludedConnectionIds) => _client;
            public IPracticeClient Groups(IReadOnlyList<string> groupNames) => _client;
            public IPracticeClient User(string userId) => _client;
            public IPracticeClient Users(IReadOnlyList<string> userIds) => _client;
        }

        public IHubClients<IPracticeClient> Clients { get; } = new ClientsProxy();
        public IGroupManager Groups => throw new NotSupportedException();
    }

    [Fact(DisplayName = "PG-M3-01: MF-01 English flows trên PostgreSQL 16 (QuestionTypeIds, Part 4 blocked, 3-col NULLS NOT DISTINCT, Cloze/Stimulus/Writing grading)")]
    public async Task Mf01_EnglishPractice_EndToEnd_OnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        Guid courseId;
        Guid studentId;
        Guid clozeTypeId;
        Guid listeningTypeId;
        Guid writingTypeId;
        Guid part4TypeId;
        Guid clozeQuestionId;
        Guid listeningQuestionId;
        Guid part4QuestionId;
        Guid listeningItem1Id;
        Guid listeningItem2Id;
        string listeningAudioKey;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            courseId = academic.Course.Id;
            studentId = academic.Student.Id;

            academic.Course.Code = "ENT403";
            academic.Course.ExamInputMode = ExamInputMode.VoiceOnly;

            var program = new AcademicProgram
            {
                Code = "ENT",
                Name = "English",
                DepartmentHeadUserId = academic.Lecturer.Id,
                IsActive = true
            };
            seed.AcademicPrograms.Add(program);
            academic.Course.AcademicProgram = program;
            academic.Course.AcademicProgramId = program.Id;

            var cls = new Class
            {
                CourseId = courseId,
                SemesterId = academic.Course.SemesterId,
                LecturerId = academic.Lecturer.Id,
                Code = $"EN{Guid.NewGuid():N}"[..10],
                Name = "ENT403 Class",
                IsActive = true
            };
            seed.Classes.Add(cls);
            seed.ClassEnrollments.Add(new ClassEnrollment
            {
                Class = cls,
                StudentId = studentId,
                Status = "enrolled"
            });

            var clozeType = new CourseQuestionType { CourseId = courseId, Code = "READ_ALOUD_CLOZE", Name = "Part 1 Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = academic.Lecturer.Id };
            var listeningType = new CourseQuestionType { CourseId = courseId, Code = "LISTENING_SPEAKING", Name = "Part 2.2 Listening", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 2, IsActive = true, CreatedBy = academic.Lecturer.Id };
            var writingType = new CourseQuestionType { CourseId = courseId, Code = "ENGLISH_WRITING", Name = "Part 3 Writing", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 3, IsActive = true, CreatedBy = academic.Lecturer.Id };
            var part4Type = new CourseQuestionType { CourseId = courseId, Code = "AI_ROLEPLAY", Name = "Part 4 Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, DisplayOrder = 4, IsActive = true, CreatedBy = academic.Lecturer.Id };
            seed.CourseQuestionTypes.AddRange(clozeType, listeningType, writingType, part4Type);
            await seed.SaveChangesAsync();

            clozeTypeId = clozeType.Id;
            listeningTypeId = listeningType.Id;
            writingTypeId = writingType.Id;
            part4TypeId = part4Type.Id;

            var c1 = new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Content", MaxScore = 5.0m, Weight = 0.5m, OrderIndex = 1 };
            var c2 = new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Language", MaxScore = 5.0m, Weight = 0.5m, OrderIndex = 2 };
            seed.RubricCriteria.AddRange(c1, c2);

            listeningAudioKey = $"exam-media/questions/{courseId:D}/0123456789abcdef0123456789abcdef.mp3";

            var clozeQ = new PracticeQuestion
            {
                CourseId = courseId,
                CloId = academic.Clo.Id,
                QuestionTypeId = clozeTypeId,
                RubricId = academic.Rubric.Id,
                Title = "PG Cloze",
                Content = "Fill (1) r_____ and (2) f_____.",
                SampleAnswer = "[Key: (1) routine, (2) focus] Build daily routine and keep focus.",
                Difficulty = QuestionDifficulty.Easy,
                BloomLevel = BloomLevel.Understand,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };
            var listeningQ = new PracticeQuestion
            {
                CourseId = courseId,
                CloId = academic.Clo.Id,
                QuestionTypeId = listeningTypeId,
                RubricId = academic.Rubric.Id,
                Title = "PG Listening",
                Content = "Listen and answer 2 questions.",
                SampleAnswer = "PG_AUDIO_TRANSCRIPT: Workshop begins at 9 AM in Room B204.",
                AudioObjectKey = listeningAudioKey,
                AuthoringConfigJson = "{\"maxAudioPlays\":2}",
                Difficulty = QuestionDifficulty.Medium,
                BloomLevel = BloomLevel.Apply,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };
            var writingQ = new PracticeQuestion
            {
                CourseId = courseId,
                CloId = academic.Clo.Id,
                QuestionTypeId = writingTypeId,
                RubricId = academic.Rubric.Id,
                Title = "PG Writing",
                Content = "Discuss pros and cons of online study.",
                SampleAnswer = "Balanced essay sample answer with sufficient length for validation.",
                Difficulty = QuestionDifficulty.Hard,
                BloomLevel = BloomLevel.Analyze,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };
            var part4Q = new PracticeQuestion
            {
                CourseId = courseId,
                CloId = academic.Clo.Id,
                QuestionTypeId = part4TypeId,
                RubricId = academic.Rubric.Id,
                Title = "PG Part 4",
                Content = "Roleplay blocked",
                Difficulty = QuestionDifficulty.Easy,
                BloomLevel = BloomLevel.Apply,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };

            seed.PracticeQuestions.AddRange(clozeQ, listeningQ, writingQ, part4Q);
            await seed.SaveChangesAsync();

            clozeQuestionId = clozeQ.Id;
            listeningQuestionId = listeningQ.Id;
            part4QuestionId = part4Q.Id;

            seed.PracticeQuestionItems.AddRange(
                new PracticeQuestionItem { PracticeQuestionId = clozeQ.Id, OrderIndex = 1, PromptText = "Blank 1", ExpectedAnswer = "routine", InternalWeight = 1.0000m },
                new PracticeQuestionItem { PracticeQuestionId = clozeQ.Id, OrderIndex = 2, PromptText = "Blank 2", ExpectedAnswer = "focus", InternalWeight = 1.0000m });

            var li1 = new PracticeQuestionItem { PracticeQuestionId = listeningQ.Id, OrderIndex = 1, PromptText = "When does it start?", ExpectedAnswer = "9 AM", InternalWeight = 1.0000m };
            var li2 = new PracticeQuestionItem { PracticeQuestionId = listeningQ.Id, OrderIndex = 2, PromptText = "Which room?", ExpectedAnswer = "Room B204", InternalWeight = 3.0000m };
            seed.PracticeQuestionItems.AddRange(li1, li2);
            await seed.SaveChangesAsync();
            listeningItem1Id = li1.Id;
            listeningItem2Id = li2.Id;
        }

        var storageStub = new StubStorageService(listeningAudioKey, "https://r2.private/pg-presigned");
        var storageProvider = new ServiceCollection().AddSingleton<IStorageService>(storageStub).BuildServiceProvider();

        // 1. Start session with [clozeTypeId, listeningTypeId, writingTypeId] & check Part 4 rejected
        await using (var db = database.CreateContext())
        {
            var startHandler = new StartPracticeSessionCommandHandler(db, storageProvider);

            var part4Blocked = await startHandler.Handle(
                new StartPracticeSessionCommand(studentId, courseId, "easy", 1, QuestionTypeIds: [part4TypeId]),
                CancellationToken.None);
            part4Blocked.IsSuccess.Should().BeFalse();
            part4Blocked.Error.Should().Contain("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");

            var startRes = await startHandler.Handle(
                new StartPracticeSessionCommand(
                    studentId,
                    courseId,
                    Difficulty: "medium",
                    QuestionCount: 1,
                    QuestionTypeIds: [clozeTypeId, listeningTypeId, writingTypeId]),
                CancellationToken.None);
            startRes.IsSuccess.Should().BeTrue(startRes.Error);
            var qDto = startRes.Value!.Questions.Should().ContainSingle().Subject;
            qDto.QuestionId.Should().Be(listeningQuestionId);
            qDto.AudioPreviewUrl.Should().Be("https://r2.private/pg-presigned");
            qDto.Items.Should().HaveCount(2);

            // Submit both listening items (same QuestionId, different QuestionItemIds) -> PG16 3-col unique index allows!
            var queueStub = new StubQueueChannel();
            var submitHandler = new SubmitPracticeAnswerCommandHandler(db, queueStub);

            TranscriptHelper.RegisterVerifiedTranscript("It starts at 9 AM.", studentId);
            var s1 = await submitHandler.Handle(
                new SubmitPracticeAnswerCommand(startRes.Value.SessionId, listeningQuestionId, studentId, "It starts at 9 AM.", false, null, listeningItem1Id, "VOICE"),
                CancellationToken.None);
            s1.IsSuccess.Should().BeTrue(s1.Error);

            TranscriptHelper.RegisterVerifiedTranscript("In Room B204.", studentId);
            var s2 = await submitHandler.Handle(
                new SubmitPracticeAnswerCommand(startRes.Value.SessionId, listeningQuestionId, studentId, "In Room B204.", false, null, listeningItem2Id, "VOICE"),
                CancellationToken.None);
            s2.IsSuccess.Should().BeTrue(s2.Error);

            // Duplicate item 2 -> CONFLICT
            var dup2 = await submitHandler.Handle(
                new SubmitPracticeAnswerCommand(startRes.Value.SessionId, listeningQuestionId, studentId, "In Room B204.", false, null, listeningItem2Id, "VOICE"),
                CancellationToken.None);
            dup2.IsSuccess.Should().BeFalse();
            dup2.Error.Should().StartWith("CONFLICT:");

            // Start a second session covering Cloze & Writing across all difficulties -> NextQuestion draws both non-Part-4
            var multiStartRes = await startHandler.Handle(
                new StartPracticeSessionCommand(
                    studentId,
                    courseId,
                    Difficulty: null,
                    QuestionCount: 1,
                    QuestionTypeIds: [clozeTypeId, writingTypeId]),
                CancellationToken.None);
            multiStartRes.IsSuccess.Should().BeTrue(multiStartRes.Error);

            var nextRes = await new NextQuestionCommandHandler(db, storageProvider).Handle(
                new NextQuestionCommand(multiStartRes.Value!.SessionId, studentId),
                CancellationToken.None);
            nextRes.IsSuccess.Should().BeTrue(nextRes.Error);
            nextRes.Value!.HasMoreQuestions.Should().BeTrue();
            nextRes.Value.Question!.Id.Should().NotBe(part4QuestionId);

            // Submit Cloze TEXT with QuestionItemId == null twice -> PG16 NULLS NOT DISTINCT blocks duplicate!
            var clozeOk = await submitHandler.Handle(
                new SubmitPracticeAnswerCommand(multiStartRes.Value.SessionId, clozeQuestionId, studentId, "routine, focus", false, null, null, "TEXT"),
                CancellationToken.None);
            clozeOk.IsSuccess.Should().BeTrue(clozeOk.Error);

            var clozeDup = await submitHandler.Handle(
                new SubmitPracticeAnswerCommand(multiStartRes.Value.SessionId, clozeQuestionId, studentId, "routine, focus", false, null, null, "TEXT"),
                CancellationToken.None);
            clozeDup.IsSuccess.Should().BeFalse();
            clozeDup.Error.Should().StartWith("CONFLICT:");

            // Grade Cloze (Session 2) & both Listening items (Session 1) via GradingQueueWorker against real PG16
            var sc = new ServiceCollection();
            sc.AddScoped(_ => database.CreateContext());
            sc.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
            sc.AddSingleton<IAiGradingService>(new StubAiGradingService());
            await using var provider = sc.BuildServiceProvider();

            var worker = new GradingQueueWorker(
                queueStub,
                provider,
                new NoOpPracticeHubContext(),
                NullLogger<GradingQueueWorker>.Instance);
            var processMethod = typeof(GradingQueueWorker).GetMethod(
                "ProcessGradingTaskAsync",
                System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!;

            await (Task)processMethod.Invoke(worker, [new GradingTask { AnswerId = clozeOk.Value, SessionId = multiStartRes.Value.SessionId, QuestionId = clozeQuestionId, StudentId = studentId, AnswerText = "routine, focus", InputModality = "TEXT" }, CancellationToken.None])!;
            await (Task)processMethod.Invoke(worker, [new GradingTask { AnswerId = s1.Value, SessionId = startRes.Value.SessionId, QuestionId = listeningQuestionId, QuestionItemId = listeningItem1Id, StudentId = studentId, AnswerText = "It starts at 9 AM.", InputModality = "VOICE" }, CancellationToken.None])!;
            await (Task)processMethod.Invoke(worker, [new GradingTask { AnswerId = s2.Value, SessionId = startRes.Value.SessionId, QuestionId = listeningQuestionId, QuestionItemId = listeningItem2Id, StudentId = studentId, AnswerText = "In Room B204.", InputModality = "VOICE" }, CancellationToken.None])!;

            // Verify GetPracticeSession returns weighted listening score (4*1 + 8*3)/4 = 7.00 and Cloze score = 10.00
            var detailRes1 = await new GetPracticeSessionQueryHandler(database.CreateContext(), serviceProvider: storageProvider).Handle(
                new GetPracticeSessionQuery(startRes.Value.SessionId, studentId),
                CancellationToken.None);
            detailRes1.IsSuccess.Should().BeTrue(detailRes1.Error);
            detailRes1.Value!.TotalScore.Should().Be(7.00m);
            detailRes1.Value.Answers.Should().HaveCount(2);
            detailRes1.Value.Answers.Should().OnlyContain(a => !a.NeedsFollowUp);

            var detailRes2 = await new GetPracticeSessionQueryHandler(database.CreateContext(), serviceProvider: storageProvider).Handle(
                new GetPracticeSessionQuery(multiStartRes.Value.SessionId, studentId),
                CancellationToken.None);
            detailRes2.IsSuccess.Should().BeTrue(detailRes2.Error);
            detailRes2.Value!.TotalScore.Should().Be(10.00m);
            detailRes2.Value.Answers.Should().ContainSingle();
            detailRes2.Value.Answers[0].InputModality.Should().Be("TEXT");
            detailRes2.Value.Answers[0].NeedsFollowUp.Should().BeFalse();
        }
    }
}
