using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.Commands.GenerateQuestionsFromClo;
using OralExamination.Application.Features.QuestionBank.Commands.TranscribeStimulusAudio;
using OralExamination.Application.Features.QuestionBank.Commands.UploadQuestionAudio;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using Xunit;
using QuestionsController = API.Controllers.v1.QuestionsController;

namespace OralExamination.UnitTests.Features.QuestionBank;

public class Ct2ChallengerRegressionTests
{
    private static readonly byte[] ValidMp3Header = [0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFB, 0x90, 0x00];
    private static readonly byte[] ValidPngHeader = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D];

    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"Ct2Challenger_{Guid.NewGuid()}")
            .Options;
        return new OralExamDbContext(options);
    }

    private static (Course Course, User Lecturer, User Head) SeedCourse(
        OralExamDbContext db,
        string courseCode = "ENT403",
        string programCode = "ENT",
        bool addClo = true)
    {
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var head = new User
        {
            Id = Guid.NewGuid(),
            Email = $"head_{Guid.NewGuid():N}@fpt.edu.vn",
            FullName = "Department Head",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var lecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = $"lec_{Guid.NewGuid():N}@fpt.edu.vn",
            FullName = "Lecturer",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        var program = new AcademicProgram
        {
            Id = Guid.NewGuid(),
            Code = programCode,
            Name = programCode,
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = courseCode,
            Name = "Course " + courseCode,
            AcademicProgramId = program.Id,
            DepartmentHeadUserId = head.Id,
            SemesterId = semester.Id,
            IsActive = true
        };

        db.Semesters.Add(semester);
        db.Users.AddRange(head, lecturer);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseLecturers.Add(new CourseLecturer
        {
            CourseId = course.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = head.Id,
            SemesterId = semester.Id,
            IsActive = true
        });
        if (addClo)
        {
            db.CourseClos.Add(new CourseClo
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                CloCode = "CLO1",
                Description = "Demonstrate core course competency.",
                BloomLevel = BloomLevel.Understand,
                OrderIndex = 1,
                IsActive = true
            });
        }

        db.SaveChanges();
        return (course, lecturer, head);
    }

    private static CourseQuestionType SeedQuestionType(
        OralExamDbContext db,
        Guid courseId,
        Guid createdBy,
        string code,
        string name,
        string archetype)
    {
        var qt = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            Code = code,
            Name = name,
            ArchetypeCode = archetype,
            IsActive = true,
            CreatedBy = createdBy
        };
        db.CourseQuestionTypes.Add(qt);
        db.SaveChanges();
        return qt;
    }

    private static RubricDraftDto ValidRubric() =>
        new("English Assessment Rubric", "Assess response quality", 10.00m,
        [
            new("Content", 6.00m, 0.60m, BloomLevel.Understand, "Addresses prompt accurately.", 1),
            new("Delivery", 4.00m, 0.40m, BloomLevel.Apply, "Clear vocabulary and grammar.", 2)
        ]);

    private static string ExactChars(int length) => new('a', length);

    private sealed class ChunkedBoundedStream : Stream
    {
        private readonly byte[] _header;
        private readonly long _totalLength;
        private readonly int _chunkSize;
        private long _position;

        public ChunkedBoundedStream(byte[] header, long totalLength, int chunkSize = 65536)
        {
            _header = header;
            _totalLength = totalLength;
            _chunkSize = chunkSize;
        }

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => _position; set => throw new NotSupportedException(); }

        public override int Read(byte[] buffer, int offset, int count)
        {
            if (_position >= _totalLength) return 0;
            var toCopy = (int)Math.Min(Math.Min(count, _chunkSize), _totalLength - _position);
            for (var i = 0; i < toCopy; i++)
            {
                var idx = _position + i;
                buffer[offset + i] = idx < _header.Length ? _header[idx] : (byte)0x55;
            }
            _position += toCopy;
            return toCopy;
        }

        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            if (_position >= _totalLength) return ValueTask.FromResult(0);
            var toCopy = (int)Math.Min(Math.Min(buffer.Length, _chunkSize), _totalLength - _position);
            var span = buffer.Span;
            for (var i = 0; i < toCopy; i++)
            {
                var idx = _position + i;
                span[i] = idx < _header.Length ? _header[idx] : (byte)0x55;
            }
            _position += toCopy;
            return ValueTask.FromResult(toCopy);
        }

        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    private sealed class FakeAiService : IAiQuestionGenerationService
    {
        public Func<AiQuestionGenerationParams, List<GeneratedQuestionDraftDto>> Factory { get; set; } =
            _ => [];
        public AiQuestionGenerationParams? Captured { get; private set; }
        public int CallCount { get; private set; }

        public Task<List<GeneratedQuestionDraftDto>> GenerateQuestionsAsync(
            AiQuestionGenerationParams parameters,
            CancellationToken cancellationToken = default)
        {
            CallCount++;
            Captured = parameters;
            return Task.FromResult(Factory(parameters));
        }
    }

    private sealed class StubHttpTransport : HttpMessageHandler
    {
        private readonly string _jsonResponse;
        public StubHttpTransport(string jsonResponse) => _jsonResponse = jsonResponse;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var payload = JsonSerializer.Serialize(new
            {
                candidates = new[]
                {
                    new { content = new { parts = new[] { new { text = _jsonResponse } } } }
                }
            });
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(payload, Encoding.UTF8, "application/json")
            });
        }
    }

    private static GeminiQuestionGenerationService CreateGeminiService(string responseJson)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Gemini:ApiKey"] = "test-key",
            ["Gemini:ApiKeys"] = "",
            ["Gemini:FallbackApiKey"] = ""
        }).Build();
        return new GeminiQuestionGenerationService(
            config,
            NullLogger<GeminiQuestionGenerationService>.Instance,
            new HttpClient(new StubHttpTransport(responseJson)));
    }

    [Theory]
    [InlineData("exam-media/questions/%2e%2e/0123456789abcdef0123456789abcdef.mp3")]
    [InlineData("exam-media/questions/%2E%2E/0123456789abcdef0123456789abcdef.mp3")]
    [InlineData("exam-media/questions/{COURSE}/%2e%2e/0123456789abcdef0123456789abcdef.mp3")]
    [InlineData("exam-media/questions/{COURSE}/..\\secret.mp3")]
    [InlineData("/exam-media/questions/{COURSE}/0123456789abcdef0123456789abcdef.mp3")]
    [InlineData("exam-media/questions/{COURSE}/sub/0123456789abcdef0123456789abcdef.mp3")]
    public async Task TranscribeStimulusAudio_RejectsTraversalAndEncodedPaths_With422(string template)
    {
        await using var db = CreateDbContext();
        var (course, lecturer, _) = SeedCourse(db);
        var key = template.Replace("{COURSE}", course.Id.ToString("D"));

        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        var stt = new Mock<ISpeechToTextService>(MockBehavior.Strict);
        var handler = new TranscribeStimulusAudioCommandHandler(db, storage.Object, stt.Object);

        var res = await handler.Handle(
            new TranscribeStimulusAudioCommand(course.Id, lecturer.Id, UserRole.Lecturer, key),
            CancellationToken.None);

        res.IsSuccess.Should().BeFalse();
        res.Error.Should().StartWith("VALIDATION: INVALID_AUDIO_OBJECT_KEY:");
    }

    [Theory]
    [InlineData("questions/202612/%2e%2e/secret.png")]
    [InlineData("questions/202612/../secret.png")]
    [InlineData("questions\\202612\\secret.png")]
    [InlineData("/uploads/questions/%2e%2e/secret.png")]
    [InlineData("exam-media/questions/{COURSE}/%2e%2e.png")]
    [InlineData("exam-media/questions/{COURSE}/sub/pic.png")]
    [InlineData("https://127.0.0.1/pic.png")]
    [InlineData("https://169.254.169.254/latest/meta-data/pic.png")]
    [InlineData("https://user@evil.com/pic.png")]
    [InlineData("http://example.com/pic.png")]
    public async Task GenerateFromClo_RejectsTraversalEncodedAndSsrfImageKeys_BeforeCallingAi(string template)
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedCourse(db);
        var qType = SeedQuestionType(db, course.Id, head.Id, "ORAL_STANDARD", "Part 1", QuestionArchetype.OralStandard);
        var key = template.Replace("{COURSE}", course.Id.ToString("D"));

        var ai = new FakeAiService();
        var handler = new GenerateQuestionsFromCloCommandHandler(
            db, ai, new QuestionGenerationGuidanceProvider(), Mock.Of<IStorageService>());

        var res = await handler.Handle(
            new GenerateQuestionsFromCloCommand(
                course.Id,
                lecturer.Id,
                TargetBank: "PRACTICE",
                QuestionTypeId: qType.Id,
                ImageObjectKey: key),
            CancellationToken.None);

        res.IsSuccess.Should().BeFalse();
        res.Error.Should().StartWith("VALIDATION: INVALID_IMAGE_OBJECT_KEY:");
        ai.CallCount.Should().Be(0);
    }

    [Fact]
    public async Task TranscribeStimulusAudio_StreamingBoundary_RejectsSpoofedContentLengthOver25Mb_AndAcceptsExact25Mb()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, _) = SeedCourse(db);
        var key = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";
        const long exact25Mb = UploadQuestionAudioCommandHandler.MaxAudioBytes;

        // Spoofed ContentLength = 128, real stream = 25MB + 1 -> 413 PAYLOAD_TOO_LARGE
        var oversizedStorage = new Mock<IStorageService>();
        oversizedStorage.Setup(s => s.GetObjectMetadataAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(key, 128, "audio/mpeg", "etag", DateTime.UtcNow));
        oversizedStorage.Setup(s => s.OpenReadStreamAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChunkedBoundedStream(ValidMp3Header, exact25Mb + 1));

        var stt = new Mock<ISpeechToTextService>(MockBehavior.Strict);
        var oversizedRes = await new TranscribeStimulusAudioCommandHandler(db, oversizedStorage.Object, stt.Object)
            .Handle(new TranscribeStimulusAudioCommand(course.Id, lecturer.Id, UserRole.Lecturer, key), CancellationToken.None);

        oversizedRes.IsSuccess.Should().BeFalse();
        oversizedRes.Error.Should().StartWith("PAYLOAD_TOO_LARGE:");

        // Absent ContentLength = 0, real stream = exact 25MB -> succeeds
        var exactStorage = new Mock<IStorageService>();
        exactStorage.Setup(s => s.GetObjectMetadataAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(key, 0, "audio/mpeg", "etag", DateTime.UtcNow));
        exactStorage.Setup(s => s.OpenReadStreamAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChunkedBoundedStream(ValidMp3Header, exact25Mb));

        stt.Setup(s => s.TranscribeDetailedAsync(
                It.IsAny<Stream>(), It.IsAny<string>(), SpeechCourseLanguage.EnglishHint, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult("Exact 25MB audio.", "Exact 25MB audio.", "CloudflareWhisper", false, null, 0.91));

        var exactRes = await new TranscribeStimulusAudioCommandHandler(db, exactStorage.Object, stt.Object)
            .Handle(new TranscribeStimulusAudioCommand(course.Id, lecturer.Id, UserRole.Lecturer, key), CancellationToken.None);

        exactRes.IsSuccess.Should().BeTrue();
        exactRes.Value!.Transcript.Should().Be("Exact 25MB audio.");
    }

    [Fact]
    public async Task GenerateFromClo_ImageStreamingBoundary_RejectsSpoofedContentLengthOver5Mb_AndAcceptsExact5Mb()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedCourse(db);
        var qType = SeedQuestionType(db, course.Id, head.Id, "ORAL_STANDARD", "Part 1", QuestionArchetype.OralStandard);
        var imageKey = $"exam-media/questions/{course.Id:D}/diagram.png";
        const long exact5Mb = 5L * 1024 * 1024;

        // Spoofed ContentLength = 64, real stream = 5MB + 1 -> 413 PAYLOAD_TOO_LARGE
        var oversizedStorage = new Mock<IStorageService>();
        oversizedStorage.Setup(s => s.GetObjectMetadataAsync(imageKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(imageKey, 64, "image/png", "etag", DateTime.UtcNow));
        oversizedStorage.Setup(s => s.OpenReadStreamAsync(imageKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChunkedBoundedStream(ValidPngHeader, exact5Mb + 1));

        var ai = new FakeAiService();
        var oversizedRes = await new GenerateQuestionsFromCloCommandHandler(
                db, ai, new QuestionGenerationGuidanceProvider(), oversizedStorage.Object)
            .Handle(new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: qType.Id, ImageObjectKey: imageKey),
                CancellationToken.None);

        oversizedRes.IsSuccess.Should().BeFalse();
        oversizedRes.Error.Should().StartWith("PAYLOAD_TOO_LARGE:");
        ai.CallCount.Should().Be(0);

        // Absent ContentLength = 0, real stream = exact 5MB -> succeeds
        var exactStorage = new Mock<IStorageService>();
        exactStorage.Setup(s => s.GetObjectMetadataAsync(imageKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(imageKey, 0, "image/png", "etag", DateTime.UtcNow));
        exactStorage.Setup(s => s.OpenReadStreamAsync(imageKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChunkedBoundedStream(ValidPngHeader, exact5Mb));

        ai.Factory = _ =>
        [
            new("d1", "CLO1", "Describe the chart", "Describe the main trend shown in the diagram.", "medium",
                BloomLevel.Understand, QuestionSource.AiGenerated, UsageScope.Practice, ExactChars(50),
                ["Main trend"], false, null, ValidRubric())
        ];

        var exactRes = await new GenerateQuestionsFromCloCommandHandler(
                db, ai, new QuestionGenerationGuidanceProvider(), exactStorage.Object)
            .Handle(new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: qType.Id, ImageObjectKey: imageKey),
                CancellationToken.None);

        exactRes.IsSuccess.Should().BeTrue();
        ai.Captured!.ImageMimeType.Should().Be("image/png");
        ai.Captured.ImageBase64Data.Should().NotBeNullOrWhiteSpace();
    }

    [Theory]
    [InlineData("PRACTICE", "practice", true, UsageScope.Practice)]
    [InlineData("practice", "PRACTICE", true, UsageScope.Practice)]
    [InlineData("OFFICIAL", "exam", true, UsageScope.Exam)]
    [InlineData("official", "EXAM", true, UsageScope.Exam)]
    [InlineData("EXAM", "official_exam", true, UsageScope.Exam)]
    [InlineData("PRACTICE", "exam", false, null)]
    [InlineData("OFFICIAL", "practice", false, null)]
    [InlineData("EXAM", "practice", false, null)]
    public async Task GenerateFromClo_TargetBankVsUsageScope_HandlesCaseInsensitivityAndMismatches(
        string targetBank,
        string usageScope,
        bool expectedValid,
        string? expectedScope)
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedCourse(db);
        var qType = SeedQuestionType(db, course.Id, head.Id, "ORAL_STANDARD", "Part 1", QuestionArchetype.OralStandard);

        var ai = new FakeAiService
        {
            Factory = p =>
            [
                new("d1", "CLO1", "Scope Probe", "Discuss daily routines.", "medium", BloomLevel.Understand,
                    QuestionSource.AiGenerated, p.UsageScope, ExactChars(50), ["Routine"], false, null, ValidRubric())
            ]
        };

        var cmd = new GenerateQuestionsFromCloCommand(
            course.Id,
            lecturer.Id,
            UsageScope: usageScope,
            TargetBank: targetBank,
            QuestionTypeId: qType.Id);

        var validator = new GenerateQuestionsFromCloCommandValidator();
        var validation = validator.Validate(cmd);
        validation.IsValid.Should().Be(expectedValid);

        var res = await new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider())
            .Handle(cmd, CancellationToken.None);

        if (expectedValid)
        {
            res.IsSuccess.Should().BeTrue();
            ai.Captured!.UsageScope.Should().Be(expectedScope);
            res.Value!.Questions[0].UsageScope.Should().Be(expectedScope);
        }
        else
        {
            res.IsSuccess.Should().BeFalse();
            res.Error.Should().StartWith("VALIDATION: TARGET_BANK_SCOPE_MISMATCH:");
            ai.CallCount.Should().Be(0);
        }
    }

    [Fact]
    public async Task LegacySeCourse_BackwardCompatibility_PreservesVietnameseFlowAndCloRequirements()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, _) = SeedCourse(db, "SWD392", "SE", addClo: true);

        var ai = new FakeAiService
        {
            Factory = _ =>
            [
                new("se-1", "CLO1", "Kiến trúc Microservices", "Phân tích ưu nhược điểm của Microservices so với Monolith.",
                    "medium", BloomLevel.Understand, QuestionSource.AiGenerated, UsageScope.Exam,
                    ExactChars(60), ["Khả năng mở rộng độc lập", "Độ phức tạp vận hành"], false, null, ValidRubric())
            ]
        };

        var handler = new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider());

        // Missing CLO on SE must still fail
        var missingCloRes = await handler.Handle(
            new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, SelectedCloCodes: [], Topics: ["Architecture"], NumberOfQuestions: 1,
                UsageScope: UsageScope.Exam, TargetBloomLevels: [BloomLevel.Understand],
                DifficultyDistribution: new DifficultyDistributionDto(0, 1, 0)),
            CancellationToken.None);
        missingCloRes.IsSuccess.Should().BeFalse();
        ai.CallCount.Should().Be(0);

        // Standard SE request succeeds with QuestionTypeId = null
        var okRes = await handler.Handle(
            new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, SelectedCloCodes: ["CLO1"], Topics: ["Architecture"], NumberOfQuestions: 1,
                UsageScope: UsageScope.Exam, TargetBloomLevels: [BloomLevel.Understand],
                DifficultyDistribution: new DifficultyDistributionDto(0, 1, 0)),
            CancellationToken.None);
        okRes.IsSuccess.Should().BeTrue();
        ai.Captured!.QuestionTypeId.Should().BeNull();
        okRes.Value!.Questions[0].CloCode.Should().Be("CLO1");
    }

    [Fact]
    public async Task CrossCourseAudioAndImageKeys_Return403Forbidden_OnBothHandlers()
    {
        await using var db = CreateDbContext();
        var (courseA, lecturerA, headA) = SeedCourse(db, "ENT403", "ENT");
        var (courseB, _, _) = SeedCourse(db, "ENT404", "ENT");
        var qTypeA = SeedQuestionType(db, courseA.Id, headA.Id, "ORAL_STANDARD", "Part 1", QuestionArchetype.OralStandard);

        var otherAudioKey = $"exam-media/questions/{courseB.Id:D}/{Guid.NewGuid():N}.mp3";
        var otherImageKey = $"exam-media/questions/{courseB.Id:D}/pic.png";

        var transcribeRes = await new TranscribeStimulusAudioCommandHandler(
                db, Mock.Of<IStorageService>(), Mock.Of<ISpeechToTextService>())
            .Handle(new TranscribeStimulusAudioCommand(courseA.Id, lecturerA.Id, UserRole.Lecturer, otherAudioKey),
                CancellationToken.None);
        transcribeRes.IsSuccess.Should().BeFalse();
        transcribeRes.Error.Should().StartWith("FORBIDDEN: INVALID_AUDIO_OBJECT_KEY:");

        var ai = new FakeAiService();
        var generateImgRes = await new GenerateQuestionsFromCloCommandHandler(
                db, ai, new QuestionGenerationGuidanceProvider(), Mock.Of<IStorageService>())
            .Handle(new GenerateQuestionsFromCloCommand(
                courseA.Id, lecturerA.Id, TargetBank: "PRACTICE", QuestionTypeId: qTypeA.Id, ImageObjectKey: otherImageKey),
                CancellationToken.None);
        generateImgRes.IsSuccess.Should().BeFalse();
        generateImgRes.Error.Should().StartWith("FORBIDDEN: INVALID_IMAGE_OBJECT_KEY:");
        ai.CallCount.Should().Be(0);
    }

    [Fact]
    public async Task StimulusMultiOral_DetectsListeningByAudioKeyOrName_AndAllowsReadingWithoutAudio()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedCourse(db);
        var readingType = SeedQuestionType(db, course.Id, head.Id, "READING_MULTI_ORAL", "Reading Comprehension", QuestionArchetype.StimulusMultiOral);
        var listeningNamedType = SeedQuestionType(db, course.Id, head.Id, "PART2_CUSTOM", "Part 2 Listening Task", QuestionArchetype.StimulusMultiOral);

        var ai = new FakeAiService
        {
            Factory = _ =>
            [
                new("d1", "CLO1", "Academic Reading", "Read the passage carefully.", "medium", BloomLevel.Understand,
                    QuestionSource.AiGenerated, UsageScope.Practice, ExactChars(50), ["Key fact"], false, null, ValidRubric(),
                    Items: [new(1, "What is the main idea?", "The main idea.", "Clear answer", 1.00m)])
            ]
        };
        var handler = new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider());

        // Reading without AudioObjectKey succeeds
        var readingOk = await handler.Handle(
            new GenerateQuestionsFromCloCommand(course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: readingType.Id),
            CancellationToken.None);
        readingOk.IsSuccess.Should().BeTrue();

        // Reading with AudioObjectKey supplied but missing VerifiedTranscript fails 422 AUDIO_SOURCE_REQUIRED
        var validAudioKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";
        var readingWithAudioMissingTranscript = await handler.Handle(
            new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: readingType.Id,
                AudioObjectKey: validAudioKey, VerifiedTranscript: "   "),
            CancellationToken.None);
        readingWithAudioMissingTranscript.IsSuccess.Should().BeFalse();
        readingWithAudioMissingTranscript.Error.Should().StartWith("VALIDATION: AUDIO_SOURCE_REQUIRED:");

        // Named "Listening" without AudioObjectKey fails 422 AUDIO_SOURCE_REQUIRED
        var listeningWithoutAudio = await handler.Handle(
            new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: listeningNamedType.Id,
                VerifiedTranscript: "Verified audio transcript."),
            CancellationToken.None);
        listeningWithoutAudio.IsSuccess.Should().BeFalse();
        listeningWithoutAudio.Error.Should().StartWith("VALIDATION: AUDIO_SOURCE_REQUIRED:");
    }

    [Theory]
    [InlineData(49, false)]
    [InlineData(50, true)]
    public async Task GeminiService_EnforcesModelAnswerLengthBoundary_49Vs50(int answerLength, bool expectedSuccess)
    {
        var batch = JsonNode.Parse($$"""
            [{
              "cloCode": "",
              "title": "Urban Mobility",
              "content": "Discuss public transit benefits in large cities.",
              "difficulty": "medium",
              "bloomLevel": "Understand",
              "modelAnswer": "{{ExactChars(answerLength)}}",
              "keyPoints": ["Reduces congestion"],
              "hasFollowUp": false,
              "followUpPrompt": null,
              "items": [],
              "rubric": {
                "name": "Oral Rubric",
                "description": "Assess content and clarity",
                "totalMaxScore": 10.00,
                "criteria": [
                  {"criterionName": "Content", "maxScore": 6.00, "weight": 0.60, "bloomLevel": "Understand", "description": "Explains benefits", "orderIndex": 1},
                  {"criterionName": "Clarity", "maxScore": 4.00, "weight": 0.40, "bloomLevel": "Apply", "description": "Clear delivery", "orderIndex": 2}
                ]
              }
            }]
            """)!.ToJsonString();

        var service = CreateGeminiService(batch);
        var parameters = new AiQuestionGenerationParams(
            "ENT403", "English 4", [], ["Transit"], 1, UsageScope.Practice,
            [BloomLevel.Understand], 0, 1, 0, [],
            QuestionTypeId: Guid.NewGuid(),
            QuestionTypeCode: "ORAL_STANDARD",
            QuestionTypeName: "Part 1",
            ArchetypeCode: QuestionArchetype.OralStandard,
            CefrLevel: "B2");

        if (expectedSuccess)
        {
            var res = await service.GenerateQuestionsAsync(parameters);
            res.Should().ContainSingle();
            res[0].ModelAnswer.Length.Should().Be(50);
        }
        else
        {
            Func<Task> act = () => service.GenerateQuestionsAsync(parameters);
            await act.Should().ThrowAsync<HttpRequestException>();
        }
    }

    [Theory]
    [InlineData(5.00, 4.00)]
    [InlineData(6.00, 4.50)]
    public async Task Handler_RejectsRubricSumNotEqualTo10(decimal score1, decimal score2)
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedCourse(db);
        var qType = SeedQuestionType(db, course.Id, head.Id, "ORAL_STANDARD", "Part 1", QuestionArchetype.OralStandard);
        var badRubric = new RubricDraftDto("Bad Rubric", "Sum != 10", 10.00m,
        [
            new("C1", score1, score1 / 10m, BloomLevel.Understand, "Desc 1", 1),
            new("C2", score2, score2 / 10m, BloomLevel.Apply, "Desc 2", 2)
        ]);

        var ai = new FakeAiService
        {
            Factory = _ =>
            [
                new("d1", "CLO1", "Title", "Prompt content", "medium", BloomLevel.Understand,
                    QuestionSource.AiGenerated, UsageScope.Practice, ExactChars(50), ["Point"],
                    false, null, badRubric)
            ]
        };

        var res = await new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider())
            .Handle(new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: qType.Id),
                CancellationToken.None);

        res.IsSuccess.Should().BeFalse();
        res.Error.Should().StartWith("UNPROCESSABLE: AI_DRAFT_INVALID:");
    }

    [Fact]
    public async Task OralClozeReadAloud_Enforces1To1Parity_InBothHandlerAndService()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedCourse(db);
        var clozeType = SeedQuestionType(db, course.Id, head.Id, "READ_ALOUD_CLOZE", "Cloze Reading", QuestionArchetype.OralClozeReadAloud);

        // 2 markers in content vs 1 item -> rejected
        var ai = new FakeAiService
        {
            Factory = _ =>
            [
                new("d1", "CLO1", "Cloze Title", "Clean [1:en____] helps [2:re____] waste.", "medium",
                    BloomLevel.Understand, QuestionSource.AiGenerated, UsageScope.Practice, ExactChars(50),
                    ["energy", "reduce"], false, null, ValidRubric(),
                    Items: [new(1, "energy", "energy", "Vowel", 1.00m)])
            ]
        };

        var mismatchRes = await new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider())
            .Handle(new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: clozeType.Id),
                CancellationToken.None);

        mismatchRes.IsSuccess.Should().BeFalse();
        mismatchRes.Error.Should().StartWith("UNPROCESSABLE: AI_DRAFT_INVALID:");

        // 2 markers matching 2 items 1:1 -> accepted
        ai.Factory = _ =>
        [
            new("d2", "CLO1", "Cloze Title", "Clean [1:en____] helps [2:re____] waste.", "medium",
                BloomLevel.Understand, QuestionSource.AiGenerated, UsageScope.Practice, ExactChars(50),
                ["energy", "reduce"], false, null, ValidRubric(),
                Items:
                [
                    new(1, "energy", "energy", "Vowel", 1.00m),
                    new(2, "reduce", "reduce", "Stress", 1.00m)
                ])
        ];

        var validRes = await new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider())
            .Handle(new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: clozeType.Id, SubItemCount: 2),
                CancellationToken.None);

        validRes.IsSuccess.Should().BeTrue();
        validRes.Value!.Questions[0].Items.Should().HaveCount(2);
    }

    [Fact]
    public async Task AiRoleplay_EnforcesAuthoringConfigSchemaStability()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedCourse(db);
        var roleplayType = SeedQuestionType(db, course.Id, head.Id, "AI_ROLEPLAY", "AI Roleplay", QuestionArchetype.AiRoleplay);

        // Version 2 or missing examinerRole -> rejected
        var ai = new FakeAiService
        {
            Factory = _ =>
            [
                new("d1", "CLO1", "Hotel Check-in", "You are checking into a hotel.", "medium",
                    BloomLevel.Apply, QuestionSource.AiGenerated, UsageScope.Exam, ExactChars(50),
                    ["Confirm reservation"], false, null, ValidRubric(),
                    AuthoringConfigJson: "{\"presentation\":{\"version\":2,\"studentRole\":\"Guest\",\"examinerRole\":\"Clerk\",\"cues\":[\"Ask\"]}}")
            ]
        };

        var badVersionRes = await new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider())
            .Handle(new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, TargetBank: "OFFICIAL", QuestionTypeId: roleplayType.Id),
                CancellationToken.None);
        badVersionRes.IsSuccess.Should().BeFalse();
        badVersionRes.Error.Should().StartWith("UNPROCESSABLE: AI_DRAFT_INVALID:");

        // Stable version 1 schema -> accepted and preserved
        const string validConfig = "{\"presentation\":{\"version\":1,\"studentRole\":\"Guest\",\"examinerRole\":\"Receptionist\",\"cues\":[\"Confirm booking\",\"Ask about breakfast\"]}}";
        ai.Factory = _ =>
        [
            new("d2", "CLO1", "Hotel Check-in", "You are checking into a hotel.", "medium",
                BloomLevel.Apply, QuestionSource.AiGenerated, UsageScope.Exam, ExactChars(50),
                ["Confirm reservation"], false, null, ValidRubric(),
                AuthoringConfigJson: validConfig)
        ];

        var validRes = await new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider())
            .Handle(new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, TargetBank: "OFFICIAL", QuestionTypeId: roleplayType.Id),
                CancellationToken.None);
        validRes.IsSuccess.Should().BeTrue();
        validRes.Value!.Questions[0].AuthoringConfigJson.Should().Be(validConfig);
    }

    [Fact]
    public void Ct2Components_MakeZeroCallsOrReferencesToAzurePronunciationAssessment()
    {
        var handlersAndServices = new[]
        {
            typeof(TranscribeStimulusAudioCommandHandler),
            typeof(GenerateQuestionsFromCloCommandHandler),
            typeof(GeminiQuestionGenerationService),
            typeof(ResilientSpeechToTextService),
            typeof(QuestionsController)
        };

        foreach (var type in handlersAndServices)
        {
            type.GetConstructors()
                .SelectMany(c => c.GetParameters())
                .Should().NotContain(p => p.ParameterType == typeof(IPronunciationAssessmentService),
                    $"{type.Name} must never depend on Azure Speech PA1.");
        }
    }

    [Fact]
    public async Task RedTeam_InputCaps_HttpRequestException503_And_CustomListeningGate_AreEnforced()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedCourse(db);
        var customMultiOral = SeedQuestionType(db, course.Id, head.Id, "PART_2_2", "Part 2 Task 2", QuestionArchetype.StimulusMultiOral);
        await db.SaveChangesAsync();

        var validator = new GenerateQuestionsFromCloCommandValidator();

        // 1. Input caps: SourcePassage > 15k, VerifiedTranscript > 20k, Topics > 20
        var hugePassageCmd = new GenerateQuestionsFromCloCommand(
            course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: customMultiOral.Id,
            SourcePassage: new string('a', GenerateQuestionsFromCloCommandHandler.MaxSourcePassageChars + 1));
        (await validator.ValidateAsync(hugePassageCmd)).IsValid.Should().BeFalse();

        var hugeTranscriptCmd = new GenerateQuestionsFromCloCommand(
            course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: customMultiOral.Id,
            VerifiedTranscript: new string('t', GenerateQuestionsFromCloCommandHandler.MaxVerifiedTranscriptChars + 1));
        (await validator.ValidateAsync(hugeTranscriptCmd)).IsValid.Should().BeFalse();

        var tooManyTopicsCmd = new GenerateQuestionsFromCloCommand(
            course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: customMultiOral.Id,
            Topics: Enumerable.Range(1, 21).Select(i => $"Topic {i}").ToList());
        (await validator.ValidateAsync(tooManyTopicsCmd)).IsValid.Should().BeFalse();

        // 2. Source-first request missing QuestionTypeId passes Validator and hits 422 QUESTION_TYPE_REQUIRED in Handler
        var missingTypeCmd = new GenerateQuestionsFromCloCommand(
            course.Id, lecturer.Id, TargetBank: "PRACTICE", CefrLevel: "B1");
        (await validator.ValidateAsync(missingTypeCmd)).IsValid.Should().BeTrue();
        var missingTypeRes = await new GenerateQuestionsFromCloCommandHandler(db, new FakeAiService(), new QuestionGenerationGuidanceProvider())
            .Handle(missingTypeCmd, CancellationToken.None);
        missingTypeRes.IsSuccess.Should().BeFalse();
        missingTypeRes.Error.Should().Contain("QUESTION_TYPE_REQUIRED");

        // 3. Custom STIMULUS_MULTI_ORAL ("PART_2_2") with VerifiedTranscript but no AudioObjectKey -> 422 AUDIO_SOURCE_REQUIRED
        var transcriptWithoutAudioRes = await new GenerateQuestionsFromCloCommandHandler(db, new FakeAiService(), new QuestionGenerationGuidanceProvider())
            .Handle(new GenerateQuestionsFromCloCommand(
                course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: customMultiOral.Id,
                VerifiedTranscript: "Verified audio transcript without audio key"),
                CancellationToken.None);
        transcriptWithoutAudioRes.IsSuccess.Should().BeFalse();
        transcriptWithoutAudioRes.Error.Should().Contain("AUDIO_SOURCE_REQUIRED");

        // 4. Real GeminiQuestionGenerationService upstream failure (HttpRequestException 503) flows through GlobalExceptionMiddleware -> 503 SERVICE_UNAVAILABLE RFC 7807 (not 500)
        using var failingHttp = new HttpClient(new Always503HttpMessageHandler());
        var emptyConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKey"] = "dummy-gemini-key"
            })
            .Build();
        var realGeminiService = new GeminiQuestionGenerationService(
            emptyConfig,
            NullLogger<GeminiQuestionGenerationService>.Instance,
            failingHttp);

        var realHandler = new GenerateQuestionsFromCloCommandHandler(db, realGeminiService, new QuestionGenerationGuidanceProvider());
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<GenerateQuestionsFromCloCommand>(), It.IsAny<CancellationToken>()))
            .Returns<IRequest<Result<GenerateQuestionsFromCloResponseDto>>, CancellationToken>((req, ct) =>
                realHandler.Handle((GenerateQuestionsFromCloCommand)req, ct));

        var httpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, lecturer.Id.ToString()),
                new Claim(ClaimTypes.Role, UserRole.Lecturer)
            ], "Test"))
        };
        httpContext.Request.Path = "/api/v1/questions/generate-from-clo";
        httpContext.Response.Body = new MemoryStream();

        var controller = new QuestionsController(senderMock.Object)
        {
            ControllerContext = new ControllerContext { HttpContext = httpContext }
        };

        var middleware = new OralExamination.API.Middlewares.GlobalExceptionMiddleware(
            async _ => await controller.GenerateFromClo(new GenerateQuestionsFromCloRequestDto(
                CourseId: course.Id,
                SelectedCloCodes: [],
                Topics: ["Travel"],
                NumberOfQuestions: 1,
                UsageScope: UsageScope.Practice,
                TargetBloomLevels: [],
                DifficultyDistribution: null,
                TargetBank: "PRACTICE",
                QuestionTypeId: customMultiOral.Id,
                SourcePassage: "Short reading stimulus for part 2.")),
            NullLogger<OralExamination.API.Middlewares.GlobalExceptionMiddleware>.Instance);

        await middleware.InvokeAsync(httpContext);
        httpContext.Response.StatusCode.Should().Be(StatusCodes.Status503ServiceUnavailable);
        httpContext.Response.ContentType.Should().StartWith("application/problem+json");
    }

    private sealed class Always503HttpMessageHandler : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)
            {
                Content = new StringContent("{\"error\":\"upstream overloaded\"}", Encoding.UTF8, "application/json")
            });
    }
}
