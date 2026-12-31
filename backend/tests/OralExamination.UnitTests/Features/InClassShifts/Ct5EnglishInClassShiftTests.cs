using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Reflection;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.IdentityModel.Tokens;
using Moq;
using OralExamination.API.Hubs;
using OralExamination.API.Workers;
using OralExamination.Application;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Common.Security;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.CreateInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.FinalizeInClassShiftGrades;
using OralExamination.Application.Features.InClassShifts.Commands.ResumeInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.SubmitInClassShiftAnswer;
using OralExamination.Application.Features.InClassShifts.Commands.UpdateInClassShift;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftById;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftPoolStats;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftSubmissions;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftsByClass;
using OralExamination.Application.Features.InClassShifts.Queries.GetMyInClassShifts;
using OralExamination.Application.Features.InClassShifts.Queries.GetStudentInClassSubmission;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Authentication;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Features.InClassShifts;

public sealed class Ct5EnglishInClassShiftTests
{
    private static byte[] WordClip()
    {
        var bytes = new byte[512];
        "OggS"u8.CopyTo(bytes);
        return bytes;
    }

    private static ISpeechToTextService WordSpeech()
    {
        var mock = new Mock<ISpeechToTextService>();
        var words = new Queue<string>(["routine", "focus"]);
        mock.Setup(x => x.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => {
                var word = words.Dequeue();
                return new OralExamination.Application.Common.Models.SpeechTranscriptionResult(word, word, "test", false, null, 0.98);
            });
        return mock.Object;
    }

    private const string JwtSigningKey = "SuperSecretKeyForCt5EnglishInClassShiftMustBeAtLeast32Bytes!";
    private const string JwtIssuer = "Ct5InClassIssuer";
    private const string JwtAudience = "Ct5InClassAudience";

    private static OralExamDbContext CreateDbContext(string? dbName = null) =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? Guid.NewGuid().ToString())
            .Options);

    private sealed class StubStorageService(string expectedKey, string downloadUrl) : IStorageService
    {
        public int UploadCalls { get; private set; }
        public int PresignedDownloadCalls { get; private set; }

        public Task<string> UploadFileAsync(Stream fileStream, string objectKey, string contentType)
        {
            UploadCalls++;
            throw new NotSupportedException("Zero-R2 for MF-05 student answers.");
        }

        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(
            string objectKey,
            string contentType,
            TimeSpan expiresIn,
            CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(
            string objectKey,
            TimeSpan expiresIn,
            CancellationToken cancellationToken = default)
        {
            PresignedDownloadCalls++;
            expiresIn.Should().Be(TimeSpan.FromMinutes(5));
            return Task.FromResult(new StoragePresignedDownloadResult(
                string.Equals(objectKey, expectedKey, StringComparison.Ordinal) ? downloadUrl : $"https://r2.private/{objectKey}",
                objectKey,
                DateTime.UtcNow.Add(expiresIn)));
        }

        public Task<StorageObjectMetadata?> GetObjectMetadataAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult<StorageObjectMetadata?>(null);

        public Task<bool> ObjectExistsAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult(false);

        public Task<bool> VerifySha256Async(string objectKey, string expectedSha256Hex, CancellationToken cancellationToken = default) =>
            Task.FromResult(false);
    }

    private sealed class RecordingQueueChannel : IGradingQueueChannel
    {
        public List<GradingTask> Tasks { get; } = [];
        public int Count => Tasks.Count;
        public int Capacity => 1000;

        public ValueTask EnqueueAsync(GradingTask task, CancellationToken cancellationToken = default)
        {
            Tasks.Add(task);
            return ValueTask.CompletedTask;
        }

        public IAsyncEnumerable<GradingTask> ReadAllAsync(CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
    }

    private sealed class NoOpPracticeHubContext : IHubContext<PracticeHub, IPracticeClient>
    {
        private sealed class Proxy : IHubClients<IPracticeClient>
        {
            private readonly IPracticeClient _client = new Mock<IPracticeClient>().Object;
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

        public IHubClients<IPracticeClient> Clients { get; } = new Proxy();
        public IGroupManager Groups => throw new NotSupportedException();
    }

    private static Rubric CreateFourCriterionRubric(Guid courseId, string name)
    {
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            Name = name,
            TotalMaxScore = 10.00m,
            IsActive = true
        };
        rubric.Criteria.Add(new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Task Achievement", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 1 });
        rubric.Criteria.Add(new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Coherence", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 2 });
        rubric.Criteria.Add(new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Lexical Resource", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 3 });
        rubric.Criteria.Add(new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Grammar", MaxScore = 2.50m, Weight = 0.25m, OrderIndex = 4 });
        return rubric;
    }

    private static async Task<(
        User Lecturer,
        User Student1,
        User Student2,
        Course Course,
        Class ClassEntity,
        CourseQuestionType ClozeType,
        CourseQuestionType ListeningType,
        CourseQuestionType WritingType,
        CourseQuestionType Part4Type,
        PracticeQuestion ClozeQ,
        PracticeQuestion ListeningQ,
        PracticeQuestion WritingQ,
        PracticeQuestion DraftQ,
        PracticeQuestion Part4Q,
        string AudioObjectKey)> SeedEnglishCourseAsync(OralExamDbContext db, string examInputMode = ExamInputMode.VoiceOnly)
    {
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.ent@fpt.edu.vn", FullName = "GV Tiếng Anh", Role = UserRole.Lecturer, IsActive = true };
        var student1 = new User { Id = Guid.NewGuid(), Email = "sv1.ent@fpt.edu.vn", FullName = "SV Một", StudentCode = "SE191001", Role = UserRole.Student, IsActive = true };
        var student2 = new User { Id = Guid.NewGuid(), Email = "sv2.ent@fpt.edu.vn", FullName = "SV Hai", StudentCode = "SE191002", Role = UserRole.Student, IsActive = true };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "ENT403",
            Name = "Academic English 4",
            AcademicProgramId = program.Id,
            AcademicProgram = program,
            ExamInputMode = examInputMode,
            IsActive = true
        };
        var cls = new Class
        {
            Id = Guid.NewGuid(),
            Code = "ENT403-01",
            Name = "Lớp ENT403-01",
            CourseId = course.Id,
            Course = course,
            LecturerId = lecturer.Id,
            IsActive = true
        };

        var clozeType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "READ_ALOUD_CLOZE",
            Name = "Part 1: Cloze",
            ArchetypeCode = QuestionArchetype.OralClozeReadAloud,
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = lecturer.Id
        };
        var listeningType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "LISTENING_SPEAKING",
            Name = "Part 2.2: Listening",
            ArchetypeCode = QuestionArchetype.StimulusMultiOral,
            DisplayOrder = 2,
            IsActive = true,
            CreatedBy = lecturer.Id
        };
        var writingType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ENGLISH_WRITING",
            Name = "Part 3: Writing",
            ArchetypeCode = QuestionArchetype.TextWriting,
            DisplayOrder = 3,
            IsActive = true,
            CreatedBy = lecturer.Id
        };
        var part4Type = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "AI_ROLEPLAY_P4",
            Name = "Part 4: Roleplay",
            ArchetypeCode = QuestionArchetype.AiRoleplay,
            DisplayOrder = 4,
            IsActive = true,
            CreatedBy = lecturer.Id
        };

        var rubric = CreateFourCriterionRubric(course.Id, "ENT403 Rubric");
        var audioKey = $"exam-media/questions/{course.Id:D}/part22_listening.mp3";

        var clozeQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = clozeType.Id,
            RubricId = rubric.Id,
            Title = "Daily Routine Cloze",
            Content = "A good (1) _____ helps students maintain (2) _____ during exam week.",
            SampleAnswer = "[Key: (1) routine, (2) focus]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            AuthoringConfigJson = "{\"blankCount\":2}"
        };
        clozeQ.Items.Add(new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = clozeQ.Id, OrderIndex = 1, PromptText = "Blank (1)", ExpectedAnswer = "routine", InternalWeight = 1.0000m });
        clozeQ.Items.Add(new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = clozeQ.Id, OrderIndex = 2, PromptText = "Blank (2)", ExpectedAnswer = "focus", InternalWeight = 1.0000m });

        var listeningQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = listeningType.Id,
            RubricId = rubric.Id,
            Title = "Campus Library Briefing",
            Content = "Listen to the briefing and answer the questions below.",
            SampleAnswer = "The campus library opens at 8 AM and the quiet study zone is on the third floor.",
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            AudioObjectKey = audioKey,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        listeningQ.Items.Add(new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = listeningQ.Id, OrderIndex = 1, PromptText = "When does the library open?", ExpectedAnswer = "8 AM", InternalWeight = 1.0000m });
        listeningQ.Items.Add(new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = listeningQ.Id, OrderIndex = 2, PromptText = "Which floor is the quiet study zone on?", ExpectedAnswer = "third floor", InternalWeight = 3.0000m });

        var writingQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = writingType.Id,
            RubricId = rubric.Id,
            Title = "Remote Learning Essay",
            Content = "Write two paragraphs discussing advantages and challenges of remote learning.",
            SampleAnswer = "Remote learning offers flexibility while requiring strong self-discipline from students.",
            Difficulty = QuestionDifficulty.Hard,
            BloomLevel = BloomLevel.Create,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var draftQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = clozeType.Id,
            RubricId = rubric.Id,
            Title = "Draft Cloze Not Approved",
            Content = "Draft (1) _____.",
            SampleAnswer = "[Key: (1) draft]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Remember,
            ApprovalStatus = ApprovalStatus.Draft,
            IsActive = true
        };

        var part4Q = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = part4Type.Id,
            RubricId = rubric.Id,
            Title = "Part 4 Roleplay Question",
            Content = "Roleplay scenario",
            SampleAnswer = "Part 4 sample answer with sufficient length for validation.",
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        db.AcademicPrograms.Add(program);
        db.Users.AddRange(lecturer, student1, student2);
        db.Courses.Add(course);
        db.Classes.Add(cls);
        db.ClassEnrollments.AddRange(
            new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = student1.Id, Status = "enrolled" },
            new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = student2.Id, Status = "enrolled" });
        db.CourseQuestionTypes.AddRange(clozeType, listeningType, writingType, part4Type);
        db.Rubrics.Add(rubric);
        db.PracticeQuestions.AddRange(clozeQ, listeningQ, writingQ, draftQ, part4Q);
        await db.SaveChangesAsync();

        return (lecturer, student1, student2, course, cls, clozeType, listeningType, writingType, part4Type, clozeQ, listeningQ, writingQ, draftQ, part4Q, audioKey);
    }

    [Fact(DisplayName = "MF-05 CT-5: PoolStats trả IsEnglishCourse = true và QuestionTypes chỉ chứa Part 1-2-3 có câu APPROVED (chặn Part 4)")]
    public async Task GetPoolStats_ReturnsEnglishFlagAndNonPart4QuestionTypesWithApprovedQuestions()
    {
        using var db = CreateDbContext();
        var (lecturer, _, _, course, cls, clozeType, listeningType, writingType, part4Type, _, _, _, _, _, _) =
            await SeedEnglishCourseAsync(db);

        // Thêm loại Part 1-3 active nhưng 0 câu APPROVED -> không trả trong danh sách QuestionTypes có câu hợp lệ
        var emptyType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "READING_MULTI_ORAL",
            Name = "Part 2.1: Reading",
            ArchetypeCode = QuestionArchetype.StimulusMultiOral,
            DisplayOrder = 5,
            IsActive = true,
            CreatedBy = lecturer.Id
        };
        db.CourseQuestionTypes.Add(emptyType);
        await db.SaveChangesAsync();

        var res = await new GetInClassShiftPoolStatsQueryHandler(db)
            .Handle(new GetInClassShiftPoolStatsQuery(lecturer.Id, cls.Id), CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value!.IsEnglishCourse.Should().BeTrue();
        res.Value.QuestionTypes.Should().NotBeNull();
        res.Value.QuestionTypes!.Select(qt => qt.QuestionTypeId)
            .Should().Equal(clozeType.Id, listeningType.Id, writingType.Id);
        res.Value.QuestionTypes!.Select(qt => qt.QuestionTypeId)
            .Should().NotContain(part4Type.Id)
            .And.NotContain(emptyType.Id);
        res.Value.CourseBankCounts.Total.Should().Be(3, "câu Draft và Part 4 không được tính");
    }

    [Fact(DisplayName = "MF-05 CT-5: Create/Update QUESTION_TYPES chặn Part 4 (422), chặn Draft basket (422), tự tắt FollowUp và hydrate TypeAllocations")]
    public async Task CreateAndUpdateShift_QuestionTypes_EnforcesPart4AndDraftGuards_AndHydratesReadQueries()
    {
        using var db = CreateDbContext();
        var (lecturer, _, _, _, cls, clozeType, listeningType, writingType, part4Type, clozeQ, listeningQ, writingQ, draftQ, _, _) =
            await SeedEnglishCourseAsync(db);

        var validator = new CreateInClassShiftCommandValidator();
        var createHandler = new CreateInClassShiftCommandHandler(db, validator);
        var start = DateTime.UtcNow.AddMinutes(10);
        var end = start.AddMinutes(50);

        // 1. Part 4 rejected with 422 PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK
        var part4Attempt = await createHandler.Handle(new CreateInClassShiftCommand(
            lecturer.Id, cls.Id, "Ca Part 4", start, end,
            QuestionPoolMode: "QUESTION_TYPES",
            TotalQuestionsPerStudent: 1,
            TypeAllocations: [new InClassShiftTypeAllocationInput(part4Type.Id, 1)]), CancellationToken.None);
        part4Attempt.IsSuccess.Should().BeFalse();
        part4Attempt.Error.Should().Contain("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");
        InClassShiftErrors.IsUnprocessablePoolError(part4Attempt.Error).Should().BeTrue();

        // 2. Draft SelectedQuestionIds rejected with 422
        var draftBasketAttempt = await createHandler.Handle(new CreateInClassShiftCommand(
            lecturer.Id, cls.Id, "Ca Draft", start, end,
            QuestionPoolMode: "QUESTION_TYPES",
            SelectedQuestionIds: [draftQ.Id],
            TotalQuestionsPerStudent: 1,
            TypeAllocations: [new InClassShiftTypeAllocationInput(clozeType.Id, 1)]), CancellationToken.None);
        draftBasketAttempt.IsSuccess.Should().BeFalse();
        InClassShiftErrors.IsUnprocessablePoolError(draftBasketAttempt.Error).Should().BeTrue();

        // 3. Valid QUESTION_TYPES creation with basket & incompatible follow-up -> HasFollowUp forced false, 3NF rows persisted
        var okCreate = await createHandler.Handle(new CreateInClassShiftCommand(
            lecturer.Id, cls.Id, "Ca ENT403 Giữa kỳ", start, end,
            QuestionPoolMode: "QUESTION_TYPES",
            SelectedQuestionIds: [clozeQ.Id, listeningQ.Id, writingQ.Id],
            TotalQuestionsPerStudent: 3,
            HasFollowUp: true,
            MaxFollowUpQuestions: 2,
            TypeAllocations:
            [
                new InClassShiftTypeAllocationInput(writingType.Id, 1),
                new InClassShiftTypeAllocationInput(clozeType.Id, 1),
                new InClassShiftTypeAllocationInput(listeningType.Id, 1)
            ]), CancellationToken.None);

        okCreate.IsSuccess.Should().BeTrue(okCreate.Error);
        okCreate.Value!.QuestionPoolMode.Should().Be("QUESTION_TYPES");
        okCreate.Value.HasFollowUp.Should().BeFalse("Cloze/Multi/Writing cấm follow-up");
        okCreate.Value.MaxFollowUpQuestions.Should().Be(0);
        okCreate.Value.TypeAllocations!.Select(a => a.QuestionTypeId)
            .Should().Equal(clozeType.Id, listeningType.Id, writingType.Id);
        okCreate.Value.SelectedQuestionIds.Should().BeEquivalentTo([clozeQ.Id, listeningQ.Id, writingQ.Id]);

        var shiftId = okCreate.Value.Id;
        (await db.InClassShiftTypeAllocations.CountAsync(a => a.ShiftId == shiftId)).Should().Be(3);
        (await db.InClassShiftSelectedQuestions.CountAsync(sq => sq.ShiftId == shiftId)).Should().Be(3);

        var shiftEntity = await db.InClassExamShifts.SingleAsync(s => s.Id == shiftId);
        ResultSection.Read(shiftEntity.ResultSectionsJson).Select(r => r.Title).Distinct()
            .Should().Equal("Part 1: Cloze", "Part 2.2: Listening", "Part 3: Writing");

        // 4. UpdateInClassShift updates TypeAllocations & SelectedQuestionIds cleanly
        var updateHandler = new UpdateInClassShiftCommandHandler(db);
        var updateRes = await updateHandler.Handle(new UpdateInClassShiftCommand(
            lecturer.Id, shiftId, "Ca ENT403 Updated", start, end,
            QuestionPoolMode: "QUESTION_TYPES",
            SelectedQuestionIds: [clozeQ.Id, writingQ.Id],
            TotalQuestionsPerStudent: 2,
            HasFollowUp: true,
            MaxFollowUpQuestions: 2,
            TypeAllocations:
            [
                new InClassShiftTypeAllocationInput(clozeType.Id, 1),
                new InClassShiftTypeAllocationInput(writingType.Id, 1)
            ],
            Blueprint: [new ClassPart("Viết", 12, [writingType.Id]), new ClassPart("Đọc", 8, [clozeType.Id])]), CancellationToken.None);
        updateRes.IsSuccess.Should().BeTrue(updateRes.Error);

        // 5. Read queries hydrate updated TypeAllocations & SelectedQuestionIds
        var byClass = await new GetInClassShiftsByClassQueryHandler(db)
            .Handle(new GetInClassShiftsByClassQuery(lecturer.Id, cls.Id), CancellationToken.None);
        byClass.IsSuccess.Should().BeTrue();
        byClass.Value![0].TypeAllocations!.Select(a => a.QuestionTypeId).Should().Equal(clozeType.Id, writingType.Id);
        byClass.Value[0].SelectedQuestionIds.Should().BeEquivalentTo([clozeQ.Id, writingQ.Id]);
        byClass.Value[0].Blueprint!.Select(part => part.Minutes).Should().Equal(12, 8);
        byClass.Value[0].Blueprint!.SelectMany(part => part.QuestionTypeIds).Should().Equal(writingType.Id, clozeType.Id);

        var detail = await new GetInClassShiftByIdQueryHandler(db)
            .Handle(new GetInClassShiftByIdQuery(lecturer.Id, shiftId), CancellationToken.None);
        detail.IsSuccess.Should().BeTrue();
        detail.Value!.TypeAllocations!.Select(a => a.QuestionTypeId).Should().Equal(clozeType.Id, writingType.Id);
        detail.Value.SelectedQuestionIds.Should().BeEquivalentTo([clozeQ.Id, writingQ.Id]);
    }

    [Fact(DisplayName = "MF-05 CT-5 HTTP Pipeline: CreateShift & UpdateShift trả về HTTP 422 ProblemDetails cho lỗi Part 4 và QUESTION_TYPES")]
    public async Task HttpPipeline_CreateAndUpdateShift_Returns422ForPart4AndTypeAllocationsErrors()
    {
        var dbName = Guid.NewGuid().ToString();
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv-http@fpt.edu.vn", FullName = "GV HTTP", Role = UserRole.Lecturer, IsActive = true, AuthVersion = 1 };

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Authentication:JwtSigningKey"] = JwtSigningKey,
                ["Authentication:JwtIssuer"] = JwtIssuer,
                ["Authentication:JwtAudience"] = JwtAudience,
                ["Authentication:AccessTokenMinutes"] = "60"
            })
            .Build();

        var builder = new WebHostBuilder()
            .ConfigureAppConfiguration((_, c) => c.AddConfiguration(config))
            .ConfigureServices((ctx, services) =>
            {
                services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
                services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
                services.AddApplication();
                services.AddOralExamAuthentication(ctx.Configuration);
                services.AddSingleton(new Mock<IGradingQueueChannel>().Object);
                services.AddControllers().AddApplicationPart(typeof(InClassShiftsController).Assembly);
                services.AddRouting();
            })
            .Configure(app =>
            {
                app.UseRouting();
                app.UseAuthentication();
                app.UseAuthorization();
                app.UseEndpoints(endpoints => endpoints.MapControllers());
            });

        using var server = new TestServer(builder);
        using var client = server.CreateClient();

        Guid classId;
        Guid part4TypeId;
        Guid clozeTypeId;
        Guid existingShiftId;

        using (var scope = server.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "Academic English", IsActive = true };
            var cls = new Class { Id = Guid.NewGuid(), Code = "ENT01", Name = "ENT01", CourseId = course.Id, LecturerId = lecturer.Id, IsActive = true };
            var p4 = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ROLEPLAY", Name = "Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, IsActive = true, CreatedBy = lecturer.Id };
            var clz = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "CLOZE", Name = "Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, IsActive = true, CreatedBy = lecturer.Id };
            var shift = new InClassExamShift
            {
                Id = Guid.NewGuid(),
                ClassId = cls.Id,
                LecturerId = lecturer.Id,
                ShiftName = "Scheduled Shift",
                StartTime = DateTime.UtcNow.AddHours(1),
                EndTime = DateTime.UtcNow.AddHours(2),
                Status = "SCHEDULED",
                TotpSecretKey = TotpPasswordHelper.GenerateSecretKey()
            };

            classId = cls.Id;
            part4TypeId = p4.Id;
            clozeTypeId = clz.Id;
            existingShiftId = shift.Id;

            db.Users.Add(lecturer);
            db.Courses.Add(course);
            db.Classes.Add(cls);
            db.CourseQuestionTypes.AddRange(p4, clz);
            db.InClassExamShifts.Add(shift);
            await db.SaveChangesAsync();
        }

        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", IssueJwt(lecturer));
        var start = DateTime.UtcNow.AddHours(2);
        var end = start.AddHours(1);

        var createPart4Res = await client.PostAsJsonAsync("/api/v1/lecturer/in-class-shifts", new
        {
            classId,
            shiftName = "Part 4 Shift",
            startTime = start,
            endTime = end,
            questionPoolMode = "QUESTION_TYPES",
            totalQuestionsPerStudent = 1,
            typeAllocations = new[] { new { questionTypeId = part4TypeId, questionCount = 1 } }
        });
        createPart4Res.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
        var createProblem = await createPart4Res.Content.ReadFromJsonAsync<ProblemDetails>();
        createProblem!.Extensions["errorCode"]?.ToString().Should().Be("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");

        var updateBadSumRes = await client.PutAsJsonAsync($"/api/v1/lecturer/in-class-shifts/{existingShiftId}", new
        {
            shiftName = "Updated Bad Sum",
            startTime = start,
            endTime = end,
            questionPoolMode = "QUESTION_TYPES",
            totalQuestionsPerStudent = 3,
            typeAllocations = new[] { new { questionTypeId = clozeTypeId, questionCount = 1 } }
        });
        updateBadSumRes.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task IndependentClassBlueprint_SetsOrderAndRejectsClosedOrFutureParts(bool advanceEarly)
    {
        using var db = CreateDbContext();
        var (lecturer, student, _, _, cls, clozeType, _, writingType, _, cloze, _, writing, _, _, _) =
            await SeedEnglishCourseAsync(db, ExamInputMode.VoiceOnly);
        var start = DateTime.UtcNow.AddMinutes(5);
        var command = new CreateInClassShiftCommand(lecturer.Id, cls.Id, "Timed", start, start.AddMinutes(50),
            QuestionPoolMode: "QUESTION_TYPES", SelectedQuestionIds: [cloze.Id, writing.Id],
            TotalQuestionsPerStudent: 2, ExamDurationMinutes: 20,
            TypeAllocations: [new(clozeType.Id, 1), new(writingType.Id, 1)],
            Blueprint: [new("Viết", 8, [writingType.Id]), new("Đọc", 12, [clozeType.Id])]);
        var create = new CreateInClassShiftCommandHandler(db, new CreateInClassShiftCommandValidator());
        var invalid = await create.Handle(command with { ExamDurationMinutes = 19 }, CancellationToken.None);
        invalid.IsSuccess.Should().BeFalse();
        var result = await create.Handle(command, CancellationToken.None);
        result.IsSuccess.Should().BeTrue(result.Error);
        var shift = await db.InClassExamShifts.SingleAsync(s => s.Id == result.Value!.Id);
        shift.Status = "IN_PROGRESS";
        shift.StartTime = DateTime.UtcNow.AddMinutes(-10);
        await db.SaveChangesAsync();
        var queue = new RecordingQueueChannel();
        var monitor = new InClassShiftSecurityMonitor();
        var enter = await new EnterInClassShiftCommandHandler(db, new EnterInClassShiftCommandValidator(),
            queue, securityMonitor: monitor).Handle(new EnterInClassShiftCommand(student.Id, shift.Id,
                TotpPasswordHelper.GenerateCode(shift.TotpSecretKey), DeviceId: "device-test"), CancellationToken.None);
        enter.IsSuccess.Should().BeTrue(enter.Error);
        enter.Value!.AssignedQuestions!.Select(q => q.QuestionId).Should().Equal(writing.Id, cloze.Id);
        enter.Value!.AssignedQuestions!.Select(q => q.EndSeconds).Should().Equal(480, 1200);
        var submit = new SubmitInClassShiftAnswerCommandHandler(db, queue, new SubmitInClassShiftAnswerCommandValidator(), monitor, WordSpeech());
        var answer = new SubmitInClassShiftAnswerCommand(student.Id, shift.Id, cloze.Id, "clip", QuestionItemId: cloze.Items.First().Id, InputModality: "VOICE", ClozeAudio: WordClip());
        var early = await submit.Handle(answer, CancellationToken.None);
        early.Error.Should().Contain("ngoài thời gian");
        var participant = await db.InClassShiftParticipants.SingleAsync(p => p.ShiftId == shift.Id);
        if (advanceEarly)
        {
            var finish = new OralExamination.Application.Features.InClassShifts.Commands.FinishStudentInClassExam
                .FinishStudentInClassExamCommandHandler(db, queue, monitor);
            var blocked = await finish.Handle(new(student.Id, shift.Id), CancellationToken.None);
            blocked.Error.Should().Contain("phần cuối");
            var handler = new OralExamination.Application.Features.AdvanceExamPartHandler(db, monitor);
            var joined = participant.JoinedAt;
            var advance = await handler.Handle(new(shift.Id, student.Id, 1, true), CancellationToken.None);
            advance.IsSuccess.Should().BeTrue(advance.Error);
            advance.Value.Should().BeInRange(719, 720);
            var retry = await handler.Handle(new(shift.Id, student.Id, 1, true), CancellationToken.None);
            retry.IsSuccess.Should().BeTrue(retry.Error);
            retry.Value.Should().BeLessThanOrEqualTo(advance.Value);
            await db.Entry(participant).ReloadAsync();
            participant.JoinedAt.Should().Be(joined);
            participant.ClosedPartCount.Should().Be(1);
        }
        else
        {
            participant.JoinedAt = DateTime.UtcNow.AddMinutes(-9);
            await db.SaveChangesAsync();
        }
        var late = await submit.Handle(answer with { QuestionId = writing.Id }, CancellationToken.None);
        late.Error.Should().Contain("ngoài thời gian");
        var valid = await submit.Handle(answer, CancellationToken.None);
        valid.IsSuccess.Should().BeTrue(valid.Error);
    }

    [Fact(DisplayName = "MF-05 CT-5: Enter/Resume hydrate Items (ẩn ExpectedAnswer), 5m Presigned GET AudioPreviewUrl, Submit kiểm soát Modality/QuestionItemId & AutoSubmit multi-item")]
    public async Task EnterResumeSubmitAndAutoSubmit_EnforcesEnglishModalities_ZeroR2_AndPresignedAudio()
    {
        using var db = CreateDbContext();
        var (lecturer, student1, student2, _, cls, clozeType, listeningType, writingType, _, clozeQ, listeningQ, writingQ, _, _, audioKey) =
            await SeedEnglishCourseAsync(db, ExamInputMode.VoiceOnly);

        var start = DateTime.UtcNow.AddMinutes(5);
        var end = start.AddMinutes(50);
        var createRes = await new CreateInClassShiftCommandHandler(db, new CreateInClassShiftCommandValidator())
            .Handle(new CreateInClassShiftCommand(
                lecturer.Id, cls.Id, "Ca ENT Full", start, end,
                QuestionPoolMode: "QUESTION_TYPES",
                TotalQuestionsPerStudent: 3,
                ExamDurationMinutes: 25,
                TypeAllocations:
                [
                    new InClassShiftTypeAllocationInput(clozeType.Id, 1),
                    new InClassShiftTypeAllocationInput(listeningType.Id, 1),
                    new InClassShiftTypeAllocationInput(writingType.Id, 1)
                ]), CancellationToken.None);
        createRes.IsSuccess.Should().BeTrue(createRes.Error);

        var shift = await db.InClassExamShifts.SingleAsync(s => s.Id == createRes.Value!.Id);
        shift.Status = "IN_PROGRESS";
        shift.StartTime = DateTime.UtcNow.AddMinutes(-2);
        await db.SaveChangesAsync();

        var storage = new StubStorageService(audioKey, "https://r2.private/presigned-5m");
        var queue = new RecordingQueueChannel();
        var monitor = new InClassShiftSecurityMonitor();
        var otp = TotpPasswordHelper.GenerateCode(shift.TotpSecretKey);

        // 1. Enter with TOTP + CT-7 device binding
        var enterRes = await new EnterInClassShiftCommandHandler(
                db, new EnterInClassShiftCommandValidator(), queue, securityMonitor: monitor, storageService: storage)
            .Handle(new EnterInClassShiftCommand(student1.Id, shift.Id, otp, DeviceId: "device-ent-1"), CancellationToken.None);
        enterRes.IsSuccess.Should().BeTrue(enterRes.Error);
        enterRes.Value!.AssignedQuestions.Should().HaveCount(3);
        enterRes.Value.AssignedQuestions!.Select(q => q.QuestionId)
            .Should().Equal(clozeQ.Id, listeningQ.Id, writingQ.Id);

        var listeningDto = enterRes.Value.AssignedQuestions![1];
        listeningDto.AudioPreviewUrl.Should().Be("https://r2.private/presigned-5m");
        listeningDto.Items.Should().HaveCount(2);
        storage.PresignedDownloadCalls.Should().BeGreaterThanOrEqualTo(1);

        // Never expose ExpectedAnswer in serialized student DTO JSON
        var json = JsonSerializer.Serialize(enterRes.Value);
        json.ToLowerInvariant().Should().NotContain("expectedanswer");
        json.Should().NotContain("8 AM");
        json.Should().NotContain("third floor");

        // 2. Resume preserves assigned questions & audio preview URL
        var resumeRes = await new ResumeInClassShiftCommandHandler(db, queue, monitor, storage)
            .Handle(new ResumeInClassShiftCommand(student1.Id, shift.Id, DeviceId: "device-ent-1"), CancellationToken.None);
        resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);
        resumeRes.Value!.AssignedQuestions!.Select(q => q.QuestionId).Should().Equal(clozeQ.Id, listeningQ.Id, writingQ.Id);
        resumeRes.Value.AssignedQuestions![1].AudioPreviewUrl.Should().Be("https://r2.private/presigned-5m");

        // 3. Submit tests
        var submitHandler = new SubmitInClassShiftAnswerCommandHandler(
            db, queue, new SubmitInClassShiftAnswerCommandValidator(), monitor, WordSpeech());

        // Cloze requires individual recordings
        var clozeTextRes = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            student1.Id, shift.Id, clozeQ.Id, "routine, focus", InputModality: "TEXT"), CancellationToken.None);
        clozeTextRes.IsSuccess.Should().BeFalse();

        // StimulusMultiOral TEXT rejected (422 VOICE_ONLY_MODE)
        var multiTextDenied = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            student1.Id, shift.Id, listeningQ.Id, "8 AM", QuestionItemId: listeningQ.Items.First().Id, InputModality: "TEXT"), CancellationToken.None);
        multiTextDenied.IsSuccess.Should().BeFalse();
        multiTextDenied.Error.Should().Contain("VOICE_ONLY_MODE");

        // StimulusMultiOral missing QuestionItemId rejected (422 INVALID_QUESTION_ITEM)
        TranscriptHelper.RegisterVerifiedTranscript("It opens at 8 AM.", student1.Id);
        var multiMissingItem = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            student1.Id, shift.Id, listeningQ.Id, "It opens at 8 AM.", QuestionItemId: null, InputModality: "VOICE"), CancellationToken.None);
        multiMissingItem.IsSuccess.Should().BeFalse();
        multiMissingItem.Error.Should().Contain("INVALID_QUESTION_ITEM");

        // StimulusMultiOral valid item 1 (VOICE) -> participant stays IN_PROGRESS
        var item1 = listeningQ.Items.OrderBy(i => i.OrderIndex).First();
        var item2 = listeningQ.Items.OrderBy(i => i.OrderIndex).Last();
        var item1Res = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            student1.Id, shift.Id, listeningQ.Id, "It opens at 8 AM.", QuestionItemId: item1.Id, InputModality: "VOICE"), CancellationToken.None);
        item1Res.IsSuccess.Should().BeTrue(item1Res.Error);
        item1Res.Value!.QuestionItemId.Should().Be(item1.Id);

        var pAfterItem1 = await db.InClassShiftParticipants.AsNoTracking()
            .SingleAsync(p => p.ShiftId == shift.Id && p.StudentId == student1.Id);
        pAfterItem1.Status.Should().Be("IN_PROGRESS", "vẫn còn câu con #2 và Writing chưa nộp");

        // CT-7 Hold still blocks English SubmitAnswer
        monitor.SetParticipantHold(shift.Id, student1.Id, true, "Kiểm tra tại lớp", lecturer.Id);
        var heldRes = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            student1.Id, shift.Id, writingQ.Id, "Essay while on hold", InputModality: "TEXT"), CancellationToken.None);
        heldRes.IsSuccess.Should().BeFalse();
        heldRes.Error.Should().Contain("PARTICIPANT_ON_HOLD");
        monitor.SetParticipantHold(shift.Id, student1.Id, false, null, lecturer.Id);

        // TextWriting VOICE rejected, TEXT accepted (bypasses VoiceOnly)
        var writingVoiceDenied = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            student1.Id, shift.Id, writingQ.Id, "Essay voice", InputModality: "VOICE"), CancellationToken.None);
        writingVoiceDenied.IsSuccess.Should().BeFalse();

        foreach (var value in new[] { "First version", "Latest essay" })
        {
            var draft = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
                student1.Id, shift.Id, writingQ.Id, value, InputModality: "TEXT", SaveWritingDraft: true), CancellationToken.None);
            draft.IsSuccess.Should().BeTrue(draft.Error);
        }
        (await db.InClassExamSubmissions.AnyAsync(s => s.ShiftId == shift.Id && s.QuestionId == writingQ.Id)).Should().BeFalse();

        // Student2 enters so we test AutoSubmit for missing multi-item + writing + cloze
        var enter2Res = await new EnterInClassShiftCommandHandler(
                db, new EnterInClassShiftCommandValidator(), queue, securityMonitor: monitor, storageService: storage)
            .Handle(new EnterInClassShiftCommand(student2.Id, shift.Id, otp, DeviceId: "device-ent-2"), CancellationToken.None);
        enter2Res.IsSuccess.Should().BeTrue();

        // Close shift -> AutoSubmit inserts missing (listeningQ, item2), (writingQ, null) for student1 and all 5 slots for student2
        shift.Status = "CLOSED";
        shift.UpdatedAt = DateTime.UtcNow.AddMinutes(-5);
        await db.SaveChangesAsync();

        var autoCount = await InClassShiftAutoSubmit.SubmitMissingAsync(db, queue, CancellationToken.None, shift.Id, respectClosedGrace: false);
        autoCount.Should().Be(9);

        var s1Subs = await db.InClassExamSubmissions.Where(s => s.ShiftId == shift.Id && s.StudentId == student1.Id).ToListAsync();
        s1Subs.Should().HaveCount(5);
        s1Subs.Single(s => s.QuestionId == writingQ.Id).Transcript.Should().Be("Latest essay");
        s1Subs.Should().Contain(s => s.QuestionId == listeningQ.Id && s.QuestionItemId == item2.Id && s.Transcript == "");
        s1Subs.Should().Contain(s => s.QuestionId == writingQ.Id && s.QuestionItemId == null && s.InputModality == "TEXT");
        storage.UploadCalls.Should().Be(0, "Zero-R2 invariant for MF-05 student submissions");
    }

    [Fact(DisplayName = "MF-05 CT-5: GradingQueueWorker chấm Cloze (0 LLM/PA1), Multi-item Stimulus, Writing, tổng hợp WeightedAvg, ẩn điểm trước FINALIZED và mở sau Finalize")]
    public async Task GradingWorkerAndScoreVisibility_GradesAndAggregatesMultiItemWeightedScores()
    {
        var dbName = Guid.NewGuid().ToString();
        using var db = CreateDbContext(dbName);
        var (lecturer, student1, _, _, cls, clozeType, listeningType, writingType, _, clozeQ, listeningQ, writingQ, _, _, _) =
            await SeedEnglishCourseAsync(db, ExamInputMode.VoiceWithTranscriptEdit);

        var start = DateTime.UtcNow.AddMinutes(-30);
        var end = DateTime.UtcNow.AddMinutes(30);
        var createRes = await new CreateInClassShiftCommandHandler(db, new CreateInClassShiftCommandValidator())
            .Handle(new CreateInClassShiftCommand(
                lecturer.Id, cls.Id, "Ca ENT Grading", start.AddMinutes(35), end.AddMinutes(60),
                QuestionPoolMode: "QUESTION_TYPES",
                TotalQuestionsPerStudent: 3,
                TypeAllocations:
                [
                    new InClassShiftTypeAllocationInput(clozeType.Id, 1),
                    new InClassShiftTypeAllocationInput(listeningType.Id, 1),
                    new InClassShiftTypeAllocationInput(writingType.Id, 1)
                ]), CancellationToken.None);
        createRes.IsSuccess.Should().BeTrue(createRes.Error);

        var shift = await db.InClassExamShifts.SingleAsync(s => s.Id == createRes.Value!.Id);
        shift.StartTime = start;
        shift.EndTime = end;
        shift.Status = "IN_PROGRESS";
        await db.SaveChangesAsync();

        var item1 = listeningQ.Items.OrderBy(i => i.OrderIndex).First(); // weight 1.0
        var item2 = listeningQ.Items.OrderBy(i => i.OrderIndex).Last();  // weight 3.0

        var queue = new RecordingQueueChannel();
        var enterRes = await new EnterInClassShiftCommandHandler(db, new EnterInClassShiftCommandValidator(), queue)
            .Handle(new EnterInClassShiftCommand(student1.Id, shift.Id, TotpPasswordHelper.GenerateCode(shift.TotpSecretKey)), CancellationToken.None);
        enterRes.IsSuccess.Should().BeTrue();

        var submitHandler = new SubmitInClassShiftAnswerCommandHandler(db, queue, new SubmitInClassShiftAnswerCommandValidator(), speech: WordSpeech());
        foreach (var blank in clozeQ.Items.OrderBy(item => item.OrderIndex))
        {
            var submitted = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(student1.Id, shift.Id,
                clozeQ.Id, "ignored", QuestionItemId: blank.Id, InputModality: "VOICE", ClozeAudio: WordClip()), CancellationToken.None);
            submitted.IsSuccess.Should().BeTrue(submitted.Error);
        }
        var subItem1 = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(student1.Id, shift.Id, listeningQ.Id, "Opens at 8 AM", QuestionItemId: item1.Id, InputModality: "VOICE"), CancellationToken.None);
        var subItem2 = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(student1.Id, shift.Id, listeningQ.Id, "On the third floor", QuestionItemId: item2.Id, InputModality: "VOICE"), CancellationToken.None);
        var subWriting = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(student1.Id, shift.Id, writingQ.Id, "Remote learning offers flexibility and requires self-discipline.", InputModality: "TEXT"), CancellationToken.None);


        subItem1.IsSuccess.Should().BeTrue();
        subItem2.IsSuccess.Should().BeTrue();
        subWriting.IsSuccess.Should().BeTrue();

        var pSubmitted = await db.InClassShiftParticipants.AsNoTracking().SingleAsync(p => p.ShiftId == shift.Id && p.StudentId == student1.Id);
        pSubmitted.Status.Should().Be("SUBMITTED");

        var llmCallCount = 0;
        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(s => s.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Returns<AiGradingRequest, CancellationToken>((req, _) =>
            {
                llmCallCount++;
                decimal score = req.GradingMode == SlotGradingMode.TextRubric
                    ? 9.00m
                    : req.QuestionContent.Contains("Which floor", StringComparison.Ordinal) ? 8.00m : 4.00m;
                return Task.FromResult(new AiGradingResult
                {
                    Score = score,
                    ConfidenceScore = 0.95m,
                    Feedback = $"Graded ({req.GradingMode})",
                    CotTrace = "unit",
                    Details = req.Criteria.Select(c => new GradingDetailDto
                    {
                        CriterionId = c.Id,
                        Score = Math.Round(score / req.Criteria.Count, 2),
                        Comment = "OK"
                    }).ToList()
                });
            });

        var inClassClientMock = new Mock<IInClassShiftClient>();
        var inClassClientsMock = new Mock<IHubClients<IInClassShiftClient>>();
        inClassClientsMock.Setup(c => c.Group(It.IsAny<string>())).Returns(inClassClientMock.Object);
        var inClassHubMock = new Mock<IHubContext<InClassShiftHub, IInClassShiftClient>>();
        inClassHubMock.Setup(h => h.Clients).Returns(inClassClientsMock.Object);

        var services = new ServiceCollection();
        services.AddScoped<IApplicationDbContext>(_ => CreateDbContext(dbName));
        services.AddSingleton(aiMock.Object);
        await using var provider = services.BuildServiceProvider();

        var worker = new GradingQueueWorker(
            queue,
            provider,
            new NoOpPracticeHubContext(),
            NullLogger<GradingQueueWorker>.Instance,
            inClassHubContext: inClassHubMock.Object);
        var processMethod = typeof(GradingQueueWorker).GetMethod(
            "ProcessInClassGradingTaskAsync",
            BindingFlags.Instance | BindingFlags.NonPublic)!;

        foreach (var task in queue.Tasks)
        {
            await (Task)processMethod.Invoke(worker, [task, CancellationToken.None])!;
        }

        // Cloze graded deterministically (0 LLM calls for Cloze -> total 3 LLM calls for item1, item2, writing)
        llmCallCount.Should().Be(3);

        // Listening weighted avg: (4.00*1 + 8.00*3) / 4 = 7.00
        // Average across 3 main questions: (10.00 + 7.00 + 9.00) / 3 = 8.67
        using var verifyDb = CreateDbContext(dbName);
        var pGraded = await verifyDb.InClassShiftParticipants.AsNoTracking().SingleAsync(p => p.ShiftId == shift.Id && p.StudentId == student1.Id);
        pGraded.Status.Should().Be("GRADED");
        pGraded.TotalAiScore.Should().Be(8.67m);
        pGraded.TotalFinalScore.Should().Be(8.67m);

        inClassClientMock.Verify(c => c.InClassSubmissionGraded(It.IsAny<object>()), Times.Exactly(10));

        // Lecturer GetInClassShiftSubmissions includes Item metadata & QuestionType metadata
        var lecturerSubs = await new GetInClassShiftSubmissionsQueryHandler(verifyDb)
            .Handle(new GetInClassShiftSubmissionsQuery(lecturer.Id, shift.Id), CancellationToken.None);
        lecturerSubs.IsSuccess.Should().BeTrue();
        lecturerSubs.Value.Should().HaveCount(5);
        lecturerSubs.Value!.Count(row => row.HasClozeAudio).Should().Be(2);
        var item2SubDto = lecturerSubs.Value!.Single(s => s.QuestionItemId == item2.Id);
        item2SubDto.QuestionItemOrderIndex.Should().Be(2);
        item2SubDto.QuestionItemPromptText.Should().Be("Which floor is the quiet study zone on?");
        item2SubDto.InputModality.Should().Be("VOICE");
        item2SubDto.QuestionTypeCode.Should().Be("LISTENING_SPEAKING");
        item2SubDto.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);

        // Student score visibility strictly hidden before FINALIZED
        var studentSubBefore = await new GetStudentInClassSubmissionQueryHandler(verifyDb)
            .Handle(new GetStudentInClassSubmissionQuery(student1.Id, shift.Id, listeningQ.Id, QuestionItemId: item2.Id), CancellationToken.None);
        studentSubBefore.IsSuccess.Should().BeTrue();
        studentSubBefore.Value!.AiScore.Should().BeNull();
        studentSubBefore.Value.FinalScore.Should().BeNull();

        // Close & Finalize
        var trackedShift = await verifyDb.InClassExamShifts.SingleAsync(s => s.Id == shift.Id);
        trackedShift.Status = "CLOSED";
        await verifyDb.SaveChangesAsync();

        var finalizeRes = await new FinalizeInClassShiftGradesCommandHandler(verifyDb, queue)
            .Handle(new FinalizeInClassShiftGradesCommand(lecturer.Id, shift.Id), CancellationToken.None);
        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);
        finalizeRes.Value!.IsLocked.Should().BeTrue();

        var studentSubAfter = await new GetStudentInClassSubmissionQueryHandler(verifyDb)
            .Handle(new GetStudentInClassSubmissionQuery(student1.Id, shift.Id, listeningQ.Id, QuestionItemId: item2.Id), CancellationToken.None);
        studentSubAfter.IsSuccess.Should().BeTrue();
        studentSubAfter.Value!.FinalScore.Should().Be(8.00m);

        var myShiftsAfter = await new GetMyInClassShiftsQueryHandler(verifyDb)
            .Handle(new GetMyInClassShiftsQuery(student1.Id), CancellationToken.None);
        myShiftsAfter.IsSuccess.Should().BeTrue();
        myShiftsAfter.Value!.Single().MyFinalScore.Should().Be(8.67m);
    }

    [Fact(DisplayName = "MF-05 CT-5: AutoSubmit (SubmitMissingAsync & SubmitExpiredPersonalExamsAsync) phát hiện và bù đủ các câu con còn thiếu kể cả khi Status = SUBMITTED với 1/3 items")]
    public async Task AutoSubmit_PadsMissingMultiItemRows_EvenWhenParticipantStatusIsSubmittedWithPartialItems()
    {
        using var db = CreateDbContext();
        var (lecturer, student1, student2, course, cls, _, listeningType, _, _, _, listeningQ, _, _, _, _) =
            await SeedEnglishCourseAsync(db, ExamInputMode.VoiceWithTranscriptEdit);

        // Bổ sung câu con #3 cho listeningQ để có đúng 3 items (1/3 đã nộp, thiếu 2/3)
        var item3 = new PracticeQuestionItem
        {
            Id = Guid.NewGuid(),
            PracticeQuestionId = listeningQ.Id,
            OrderIndex = 3,
            PromptText = "Can students bring food into the study zone?",
            ExpectedAnswer = "No, food is not allowed.",
            InternalWeight = 1.0000m
        };
        db.PracticeQuestionItems.Add(item3);

        var item1 = listeningQ.Items.OrderBy(i => i.OrderIndex).First();
        var item2 = listeningQ.Items.OrderBy(i => i.OrderIndex).Skip(1).First();

        var closedShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Closed Shift Missing Multi-Item",
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddMinutes(-10),
            UpdatedAt = DateTime.UtcNow.AddMinutes(-10),
            Status = "CLOSED",
            IsLocked = false,
            QuestionPoolMode = InClassShiftPoolConfig.QuestionTypes,
            TotalQuestionsPerStudent = 1,
            ExamDurationMinutes = 20,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey()
        };
        var expiredOpenShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Open Expired Shift Missing Multi-Item",
            StartTime = DateTime.UtcNow.AddMinutes(-40),
            EndTime = DateTime.UtcNow.AddMinutes(20),
            Status = "IN_PROGRESS",
            IsLocked = false,
            QuestionPoolMode = InClassShiftPoolConfig.QuestionTypes,
            TotalQuestionsPerStudent = 1,
            ExamDurationMinutes = 10,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey()
        };

        db.InClassExamShifts.AddRange(closedShift, expiredOpenShift);
        db.InClassShiftTypeAllocations.AddRange(
            new InClassShiftTypeAllocation { ShiftId = closedShift.Id, QuestionTypeId = listeningType.Id, QuestionCount = 1 },
            new InClassShiftTypeAllocation { ShiftId = expiredOpenShift.Id, QuestionTypeId = listeningType.Id, QuestionCount = 1 });

        // Student1: Status = SUBMITTED + FinishedAt != null nhưng mới có 1/3 items trên closedShift
        db.InClassShiftParticipants.Add(new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = closedShift.Id,
            StudentId = student1.Id,
            AssignedQuestionId = listeningQ.Id,
            AssignedQuestionIdsJson = JsonSerializer.Serialize(new[] { listeningQ.Id }),
            JoinedAt = DateTime.UtcNow.AddMinutes(-30),
            FinishedAt = DateTime.UtcNow.AddMinutes(-15),
            Status = "SUBMITTED"
        });
        db.InClassExamSubmissions.Add(new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = closedShift.Id,
            StudentId = student1.Id,
            QuestionId = listeningQ.Id,
            QuestionItemId = item1.Id,
            InputModality = "VOICE",
            Transcript = "Opens at 8 AM.",
            Status = "SUBMITTED",
            SubmittedAt = DateTime.UtcNow.AddMinutes(-16)
        });

        // Student2: Status = SUBMITTED + FinishedAt != null nhưng mới có 1/3 items trên expiredOpenShift (đã hết hạn cá nhân)
        db.InClassShiftParticipants.Add(new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = expiredOpenShift.Id,
            StudentId = student2.Id,
            AssignedQuestionId = listeningQ.Id,
            AssignedQuestionIdsJson = JsonSerializer.Serialize(new[] { listeningQ.Id }),
            JoinedAt = DateTime.UtcNow.AddMinutes(-25),
            FinishedAt = DateTime.UtcNow.AddMinutes(-20),
            Status = "SUBMITTED"
        });
        db.InClassExamSubmissions.Add(new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = expiredOpenShift.Id,
            StudentId = student2.Id,
            QuestionId = listeningQ.Id,
            QuestionItemId = item1.Id,
            InputModality = "VOICE",
            Transcript = "Opens at 8 AM.",
            Status = "SUBMITTED",
            SubmittedAt = DateTime.UtcNow.AddMinutes(-21)
        });
        await db.SaveChangesAsync();

        var queue = new RecordingQueueChannel();

        var closedPadded = await InClassShiftAutoSubmit.SubmitMissingAsync(
            db, queue, CancellationToken.None, closedShift.Id, respectClosedGrace: false);
        closedPadded.Should().Be(2, "student1 đã có 1/3 items nên phải được bù đúng 2 items còn thiếu (#2, #3)");

        var expiredPadded = await InClassShiftAutoSubmit.SubmitExpiredPersonalExamsAsync(
            db, queue, CancellationToken.None, expiredOpenShift.Id, respectGrace: true);
        expiredPadded.Should().Be(2, "student2 đã có 1/3 items trên ca hết giờ cá nhân nên phải được bù đúng 2 items còn thiếu (#2, #3)");

        var s1Subs = await db.InClassExamSubmissions.AsNoTracking()
            .Where(s => s.ShiftId == closedShift.Id && s.StudentId == student1.Id)
            .ToListAsync();
        s1Subs.Should().HaveCount(3);
        s1Subs.Select(s => s.QuestionItemId).Should().BeEquivalentTo([item1.Id, item2.Id, item3.Id]);

        var s2Subs = await db.InClassExamSubmissions.AsNoTracking()
            .Where(s => s.ShiftId == expiredOpenShift.Id && s.StudentId == student2.Id)
            .ToListAsync();
        s2Subs.Should().HaveCount(3);
        s2Subs.Select(s => s.QuestionItemId).Should().BeEquivalentTo([item1.Id, item2.Id, item3.Id]);
        queue.Tasks.Should().HaveCount(4);
    }

    private static string IssueJwt(User user)
    {
        var handler = new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler();
        var key = Encoding.UTF8.GetBytes(JwtSigningKey);
        var descriptor = new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
                new Claim("sub", user.Id.ToString()),
                new Claim(ClaimTypes.Email, user.Email),
                new Claim(ClaimTypes.Name, user.FullName),
                new Claim(ClaimTypes.Role, user.Role),
                new Claim("role", user.Role),
                new Claim("auth_version", user.AuthVersion.ToString())
            ]),
            Expires = DateTime.UtcNow.AddHours(1),
            Issuer = JwtIssuer,
            Audience = JwtAudience,
            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(key), SecurityAlgorithms.HmacSha256Signature)
        };
        return handler.WriteToken(handler.CreateToken(descriptor));
    }
}
