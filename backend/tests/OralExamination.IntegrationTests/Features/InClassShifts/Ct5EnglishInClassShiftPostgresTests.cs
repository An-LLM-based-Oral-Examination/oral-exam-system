using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.API.Hubs;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Common.Security;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.CreateInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.FinalizeInClassShiftGrades;
using OralExamination.Application.Features.InClassShifts.Commands.SubmitInClassShiftAnswer;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftById;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftPoolStats;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Features.InClassShifts;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class Ct5EnglishInClassShiftPostgresTests(PostgresFixture fixture)
{
    private sealed class StubStorageService(string expectedKey, string downloadUrl) : IStorageService
    {
        public Task<string> UploadFileAsync(Stream fileStream, string objectKey, string contentType) =>
            throw new NotSupportedException("Zero-R2 for MF-05.");

        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(
            string objectKey, string contentType, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(
            string objectKey, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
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

    private sealed class WordSpeech : ISpeechToTextService
    {
        private readonly Queue<string> words = new(["routine", "focus"]);
        public Task<string> TranscribeAudioAsync(Stream audioStream, string fileName, CancellationToken cancellationToken = default)
            => Task.FromResult(words.Dequeue());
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
            decimal score = request.GradingMode == SlotGradingMode.TextRubric
                ? 9.00m
                : request.QuestionContent.Contains("Which floor", StringComparison.Ordinal) ? 8.00m : 4.00m;
            return Task.FromResult(new AiGradingResult
            {
                Score = score,
                ConfidenceScore = 0.94m,
                Feedback = "PG Graded",
                CotTrace = "PG",
                Details = request.Criteria.Select(c => new GradingDetailDto
                {
                    CriterionId = c.Id,
                    Score = Math.Round(score / request.Criteria.Count, 2),
                    Comment = "OK"
                }).ToList()
            });
        }
    }

    private sealed class NoOpPracticeHubContext : IHubContext<PracticeHub, IPracticeClient>
    {
        private sealed class Proxy : IHubClients<IPracticeClient>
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

        private sealed class NoOpPracticeClient : IPracticeClient
        {
            public Task ReceiveGradingResult(PracticeAnswerDetailDto result) => Task.CompletedTask;
            public Task InClassSubmissionGraded(object payload) => Task.CompletedTask;
            public Task InClassShiftGradesFinalized(object payload) => Task.CompletedTask;
            public Task ReceiveGradingError(Guid answerId, string error) => Task.CompletedTask;
        }

        public IHubClients<IPracticeClient> Clients { get; } = new Proxy();
        public IGroupManager Groups => throw new NotSupportedException();
    }

    [Fact(DisplayName = "PG-M5-01: MF-05 QUESTION_TYPES end-to-end trên PostgreSQL 16 (3NF tables #59/#60, 5-col NULLS NOT DISTINCT, Cloze/Multi/Writing grading & Finalize)")]
    public async Task Mf05_EnglishInClassShift_EndToEnd_OnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        Guid lecturerId;
        Guid studentId;
        Guid courseId;
        Guid classId;
        Guid clozeTypeId;
        Guid listeningTypeId;
        Guid writingTypeId;
        Guid part4TypeId;
        Guid clozeQId;
        Guid listeningQId;
        Guid writingQId;
        Guid item1Id;
        Guid item2Id;
        string audioKey;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            lecturerId = academic.Lecturer.Id;
            studentId = academic.Student.Id;
            courseId = academic.Course.Id;

            academic.Course.Code = "ENT403";
            academic.Course.ExamInputMode = ExamInputMode.VoiceOnly;

            seed.RubricCriteria.AddRange(
                new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Task Achievement", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 1 },
                new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Coherence", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 2 },
                new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Lexical Resource", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 3 },
                new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Grammar", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 4 });

            var program = new AcademicProgram { Code = "ENT", Name = "English Program", IsActive = true };
            seed.AcademicPrograms.Add(program);
            academic.Course.AcademicProgram = program;

            var suffix = Guid.NewGuid().ToString("N")[..8];
            var cls = new Class
            {
                Code = "ENT" + suffix,
                Name = "English Class " + suffix,
                JoinCode = "J" + suffix,
                CourseId = courseId,
                SemesterId = academic.Course.SemesterId,
                LecturerId = lecturerId,
                IsActive = true
            };
            seed.Classes.Add(cls);
            seed.ClassEnrollments.Add(new ClassEnrollment { Class = cls, StudentId = studentId, Status = "enrolled" });
            classId = cls.Id;

            var clozeType = new CourseQuestionType { CourseId = courseId, Code = "READ_ALOUD_CLOZE", Name = "Part 1: Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = lecturerId };
            var listeningType = new CourseQuestionType { CourseId = courseId, Code = "LISTENING_SPEAKING", Name = "Part 2.2: Listening", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 2, IsActive = true, CreatedBy = lecturerId };
            var writingType = new CourseQuestionType { CourseId = courseId, Code = "ENGLISH_WRITING", Name = "Part 3: Writing", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 3, IsActive = true, CreatedBy = lecturerId };
            var part4Type = new CourseQuestionType { CourseId = courseId, Code = "AI_ROLEPLAY", Name = "Part 4: Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, DisplayOrder = 4, IsActive = true, CreatedBy = lecturerId };
            seed.CourseQuestionTypes.AddRange(clozeType, listeningType, writingType, part4Type);
            clozeTypeId = clozeType.Id;
            listeningTypeId = listeningType.Id;
            writingTypeId = writingType.Id;
            part4TypeId = part4Type.Id;

            audioKey = $"exam-media/questions/{courseId:D}/pg_inclass_listening.mp3";
            var clozeQ = new PracticeQuestion
            {
                CourseId = courseId,
                QuestionTypeId = clozeTypeId,
                RubricId = academic.Rubric.Id,
                Title = "PG Cloze",
                Content = "A good (1) _____ helps students (2) _____.",
                SampleAnswer = "[Key: (1) routine, (2) focus]",
                Difficulty = QuestionDifficulty.Easy,
                BloomLevel = BloomLevel.Understand,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };
            clozeQ.Items.Add(new PracticeQuestionItem { OrderIndex = 1, PromptText = "Blank (1)", ExpectedAnswer = "routine", InternalWeight = 1.0000m });
            clozeQ.Items.Add(new PracticeQuestionItem { OrderIndex = 2, PromptText = "Blank (2)", ExpectedAnswer = "focus", InternalWeight = 1.0000m });

            var listeningQ = new PracticeQuestion
            {
                CourseId = courseId,
                QuestionTypeId = listeningTypeId,
                RubricId = academic.Rubric.Id,
                Title = "PG Listening",
                Content = "Listen and answer.",
                SampleAnswer = "The campus library opens at 8 AM and the quiet study zone is on the third floor.",
                AudioObjectKey = audioKey,
                Difficulty = QuestionDifficulty.Medium,
                BloomLevel = BloomLevel.Understand,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };
            var item1 = new PracticeQuestionItem { OrderIndex = 1, PromptText = "When does it open?", ExpectedAnswer = "8 AM", InternalWeight = 1.0000m };
            var item2 = new PracticeQuestionItem { OrderIndex = 2, PromptText = "Which floor is quiet?", ExpectedAnswer = "third floor", InternalWeight = 3.0000m };
            listeningQ.Items.Add(item1);
            listeningQ.Items.Add(item2);

            var writingQ = new PracticeQuestion
            {
                CourseId = courseId,
                QuestionTypeId = writingTypeId,
                RubricId = academic.Rubric.Id,
                Title = "PG Writing",
                Content = "Discuss remote learning.",
                SampleAnswer = "Remote learning gives students flexibility while requiring strong discipline and planning.",
                Difficulty = QuestionDifficulty.Hard,
                BloomLevel = BloomLevel.Create,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };

            seed.PracticeQuestions.AddRange(clozeQ, listeningQ, writingQ);
            await seed.SaveChangesAsync();

            clozeQId = clozeQ.Id;
            listeningQId = listeningQ.Id;
            writingQId = writingQ.Id;
            item1Id = item1.Id;
            item2Id = item2.Id;
        }

        await using var db = database.CreateContext();
        var storage = new StubStorageService(audioKey, "https://r2.private/pg-inclass-presigned");
        var queue = new StubQueueChannel();

        // 1. Pool stats
        var stats = await new GetInClassShiftPoolStatsQueryHandler(db)
            .Handle(new GetInClassShiftPoolStatsQuery(lecturerId, classId), CancellationToken.None);
        stats.IsSuccess.Should().BeTrue(stats.Error);
        stats.Value!.IsEnglishCourse.Should().BeTrue();
        stats.Value.QuestionTypes!.Select(qt => qt.QuestionTypeId).Should().Equal(clozeTypeId, listeningTypeId, writingTypeId);
        stats.Value.QuestionTypes!.Select(qt => qt.QuestionTypeId).Should().NotContain(part4TypeId);

        // 2. Create shift with QUESTION_TYPES + SelectedQuestionIds
        var createRes = await new CreateInClassShiftCommandHandler(db, new CreateInClassShiftCommandValidator())
            .Handle(new CreateInClassShiftCommand(
                lecturerId,
                classId,
                "PG ENT Shift",
                DateTime.UtcNow.AddMinutes(1),
                DateTime.UtcNow.AddHours(1),
                QuestionPoolMode: "QUESTION_TYPES",
                SelectedQuestionIds: [clozeQId, listeningQId, writingQId],
                TotalQuestionsPerStudent: 3,
                ExamDurationMinutes: 20,
                Blueprint: [new("Read", 6, [clozeTypeId]), new("Listen", 7, [listeningTypeId]), new("Write", 7, [writingTypeId])],
                HasFollowUp: true,
                MaxFollowUpQuestions: 2,
                TypeAllocations:
                [
                    new InClassShiftTypeAllocationInput(clozeTypeId, 1),
                    new InClassShiftTypeAllocationInput(listeningTypeId, 1),
                    new InClassShiftTypeAllocationInput(writingTypeId, 1)
                ]), CancellationToken.None);
        createRes.IsSuccess.Should().BeTrue(createRes.Error);
        createRes.Value!.HasFollowUp.Should().BeFalse();

        var shiftId = createRes.Value.Id;
        var shiftRow = await db.InClassExamShifts.SingleAsync(s => s.Id == shiftId);
        shiftRow.Status = "IN_PROGRESS";
        shiftRow.StartTime = DateTime.UtcNow.AddMinutes(-2);
        await db.SaveChangesAsync();

        // 3. Enter shift & verify Presigned audio + Items
        var otp = TotpPasswordHelper.GenerateCode(shiftRow.TotpSecretKey);
        var enterRes = await new EnterInClassShiftCommandHandler(
                db, new EnterInClassShiftCommandValidator(), queue, storageService: storage)
            .Handle(new EnterInClassShiftCommand(studentId, shiftId, otp), CancellationToken.None);
        enterRes.IsSuccess.Should().BeTrue(enterRes.Error);
        enterRes.Value!.AssignedQuestions.Should().HaveCount(3);
        enterRes.Value.AssignedQuestions![1].AudioPreviewUrl.Should().Be("https://r2.private/pg-inclass-presigned");
        enterRes.Value.AssignedQuestions[1].Items.Should().HaveCount(2);

        // 4. Submit answers using NpgsqlBatch LoadInClassSubmissionSnapshotAsync & PersistInClassSubmissionAtomicAsync
        var submitHandler = new SubmitInClassShiftAnswerCommandHandler(
            db, queue, new SubmitInClassShiftAnswerCommandValidator(), speech: new WordSpeech());

        var blanks = await db.PracticeQuestions.Where(q => q.Id == clozeQId)
            .SelectMany(q => q.Items).OrderBy(i => i.OrderIndex).Select(i => i.Id).ToListAsync();
        blanks.Should().HaveCount(2);
        var clip = new byte[512];
        "OggS"u8.CopyTo(clip);
        foreach (var blank in blanks)
        {
            var saved = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
                studentId, shiftId, clozeQId, "clip", QuestionItemId: blank, InputModality: "VOICE",
                ClozeAudio: clip), CancellationToken.None);
            saved.IsSuccess.Should().BeTrue(saved.Error);
        }
        var replay = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            studentId, shiftId, clozeQId, "clip", QuestionItemId: blanks[0], InputModality: "VOICE",
            ClozeAudio: clip), CancellationToken.None);
        replay.IsSuccess.Should().BeTrue(replay.Error);
        clip = clip.ToArray();
        clip[^1] ^= 1;
        var dupCloze = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            studentId, shiftId, clozeQId, "other", QuestionItemId: blanks[0], InputModality: "VOICE",
            ClozeAudio: clip), CancellationToken.None);
        dupCloze.IsSuccess.Should().BeFalse();
        dupCloze.Error.Should().Be(InClassShiftErrors.DuplicateSubmission);
        var advance = new OralExamination.Application.Features.AdvanceExamPartHandler(
            db, new OralExamination.Infrastructure.Services.InClassShiftSecurityMonitor());
        var first = await advance.Handle(new(shiftId, studentId, 1, true), CancellationToken.None);
        first.IsSuccess.Should().BeTrue(first.Error);

        TranscriptHelper.RegisterVerifiedTranscript("It opens at 8 AM.", studentId);
        (await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            studentId, shiftId, listeningQId, "It opens at 8 AM.", QuestionItemId: item1Id, InputModality: "VOICE"), CancellationToken.None)).IsSuccess.Should().BeTrue();

        TranscriptHelper.RegisterVerifiedTranscript("Quiet zone is on the third floor.", studentId);
        (await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            studentId, shiftId, listeningQId, "Quiet zone is on the third floor.", QuestionItemId: item2Id, InputModality: "VOICE"), CancellationToken.None)).IsSuccess.Should().BeTrue();

        // Duplicate item 2 with different transcript -> DuplicateSubmission
        TranscriptHelper.RegisterVerifiedTranscript("Different answer for item 2.", studentId);
        var dupItem2 = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            studentId, shiftId, listeningQId, "Different answer for item 2.", QuestionItemId: item2Id, InputModality: "VOICE"), CancellationToken.None);
        dupItem2.IsSuccess.Should().BeFalse();
        dupItem2.Error.Should().Be(InClassShiftErrors.DuplicateSubmission);

        var second = await advance.Handle(new(shiftId, studentId, 2, true), CancellationToken.None);
        second.IsSuccess.Should().BeTrue(second.Error);

        var draft = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            studentId, shiftId, writingQId, "Earlier draft", InputModality: "TEXT", SaveWritingDraft: true), CancellationToken.None);
        draft.IsSuccess.Should().BeTrue(draft.Error);
        (await db.InClassShiftParticipants.AsNoTracking().SingleAsync(x => x.ShiftId == shiftId && x.StudentId == studentId))
            .ReadWritingDrafts()[writingQId].Should().Be("Earlier draft");
        (await db.InClassExamSubmissions.AnyAsync(x => x.ShiftId == shiftId && x.QuestionId == writingQId)).Should().BeFalse();

        (await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            studentId, shiftId, writingQId, "Remote learning offers flexibility and requires discipline.", InputModality: "TEXT"), CancellationToken.None)).IsSuccess.Should().BeTrue();

        queue.Enqueued.Should().HaveCount(5);

        // 5. Grade all 4 submissions via GradingQueueWorker against real PG16
        var sc = new ServiceCollection();
        sc.AddScoped(_ => database.CreateContext());
        sc.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
        sc.AddSingleton<IAiGradingService>(new StubAiGradingService());
        await using var provider = sc.BuildServiceProvider();

        var worker = new GradingQueueWorker(
            queue,
            provider,
            new NoOpPracticeHubContext(),
            NullLogger<GradingQueueWorker>.Instance);
        var processMethod = typeof(GradingQueueWorker).GetMethod(
            "ProcessInClassGradingTaskAsync",
            BindingFlags.Instance | BindingFlags.NonPublic)!;

        foreach (var task in queue.Enqueued)
        {
            await (Task)processMethod.Invoke(worker, [task, CancellationToken.None])!;
        }

        // 6. Verify weighted score aggregation & Finalize on PG16
        await using var verifyDb = database.CreateContext();
        var participant = await verifyDb.InClassShiftParticipants
            .SingleAsync(p => p.ShiftId == shiftId && p.StudentId == studentId);
        participant.Status.Should().Be("GRADED");
        participant.TotalAiScore.Should().Be(8.67m);
        participant.TotalFinalScore.Should().Be(8.67m);

        var shiftToClose = await verifyDb.InClassExamShifts.SingleAsync(s => s.Id == shiftId);
        shiftToClose.Status = "CLOSED";
        await verifyDb.SaveChangesAsync();

        var finalizeRes = await new FinalizeInClassShiftGradesCommandHandler(verifyDb, queue)
            .Handle(new FinalizeInClassShiftGradesCommand(lecturerId, shiftId), CancellationToken.None);
        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);
        finalizeRes.Value!.IsLocked.Should().BeTrue();

        var detailRes = await new GetInClassShiftByIdQueryHandler(verifyDb, storageService: storage)
            .Handle(new GetInClassShiftByIdQuery(studentId, shiftId), CancellationToken.None);
        detailRes.IsSuccess.Should().BeTrue(detailRes.Error);
        detailRes.Value!.TypeAllocations.Should().HaveCount(3);
        detailRes.Value.Submissions.Should().HaveCount(5);
        detailRes.Value.Participants.Single().TotalFinalScore.Should().Be(8.67m);
    }
}
