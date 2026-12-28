using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.Commands.TranscribeStimulusAudio;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;
using QuestionsController = API.Controllers.v1.QuestionsController;

namespace OralExamination.UnitTests.Features.QuestionBank;

public class TranscribeStimulusAudioTests
{
    private static readonly byte[] ValidMp3Bytes = [0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFB, 0x90, 0x00];
    private static readonly byte[] ValidWavBytes = [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45];

    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"TranscribeStimulusAudio_{Guid.NewGuid()}")
            .Options;
        return new OralExamDbContext(options);
    }

    private static (Course Course, User Lecturer, User Head) SeedCourse(
        OralExamDbContext db,
        string courseCode = "ENT403",
        string programCode = "ENT")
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
            FullName = "Head",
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
            Name = programCode + " Program",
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
        db.SaveChanges();
        return (course, lecturer, head);
    }

    private static QuestionsController CreateController(ISender sender, Guid userId, string role)
    {
        var claims = new[]
        {
            new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
            new Claim(ClaimTypes.Role, role)
        };
        var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"));
        var httpContext = new DefaultHttpContext { User = principal };
        httpContext.Request.Path = "/api/v1/questions/transcribe-stimulus-audio";
        return new QuestionsController(sender)
        {
            ControllerContext = new ControllerContext { HttpContext = httpContext }
        };
    }

    [Fact]
    public async Task Handle_Succeeds_ForAssignedLecturer_OnEnglishCourse_WithEnglishHint_AndZeroAzurePa1()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, _) = SeedCourse(db, "ENT403", "ENT");
        var key = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";

        var storageMock = new Mock<IStorageService>(MockBehavior.Strict);
        storageMock.Setup(s => s.GetObjectMetadataAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(key, ValidMp3Bytes.Length, "audio/mpeg", "etag", DateTime.UtcNow));
        storageMock.Setup(s => s.OpenReadStreamAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MemoryStream(ValidMp3Bytes));

        var sttMock = new Mock<ISpeechToTextService>(MockBehavior.Strict);
        sttMock.Setup(s => s.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                SpeechCourseLanguage.EnglishHint,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult(
                "  Welcome to the campus library tour.  ",
                "  Welcome to the campus library tour.  ",
                "CloudflareWhisper",
                false,
                null,
                0.96));

        var handler = new TranscribeStimulusAudioCommandHandler(db, storageMock.Object, sttMock.Object);
        var result = await handler.Handle(
            new TranscribeStimulusAudioCommand(course.Id, lecturer.Id, UserRole.Lecturer, key),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value!.CourseId.Should().Be(course.Id);
        result.Value.AudioObjectKey.Should().Be(key);
        result.Value.Transcript.Should().Be("Welcome to the campus library tour.");
        result.Value.Provider.Should().Be("CloudflareWhisper");
        result.Value.UsedFallback.Should().BeFalse();
        result.Value.ConfidenceScore.Should().Be(0.96);

        // Handler constructor must never depend on Azure Speech PA1
        typeof(TranscribeStimulusAudioCommandHandler).GetConstructors()
            .Should().OnlyContain(c => c.GetParameters()
                .All(p => p.ParameterType != typeof(IPronunciationAssessmentService)));
    }

    [Fact]
    public async Task Handle_Succeeds_ForDepartmentHead_AndPassesCourseHintForSeCourse()
    {
        await using var db = CreateDbContext();
        var (course, _, head) = SeedCourse(db, "SWD392", "SE");
        var key = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.wav";

        var storageMock = new Mock<IStorageService>(MockBehavior.Strict);
        storageMock.Setup(s => s.GetObjectMetadataAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(key, ValidWavBytes.Length, "audio/wav", "etag", DateTime.UtcNow));
        storageMock.Setup(s => s.OpenReadStreamAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MemoryStream(ValidWavBytes));

        var sttMock = new Mock<ISpeechToTextService>(MockBehavior.Strict);
        sttMock.Setup(s => s.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                "SWD392 - Course SWD392",
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult("", "", "CloudflareWhisper", false, null, 0.0));

        var handler = new TranscribeStimulusAudioCommandHandler(db, storageMock.Object, sttMock.Object);
        var result = await handler.Handle(
            new TranscribeStimulusAudioCommand(course.Id, head.Id, UserRole.DepartmentHead, key),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value!.Transcript.Should().BeEmpty();
        result.Value.RawTranscript.Should().BeEmpty();
    }

    [Fact]
    public async Task Handle_Rejects_CrossCourseAudioKey_WithForbidden_AndControllerMaps403()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, _) = SeedCourse(db, "ENT403", "ENT");
        var otherCourseId = Guid.NewGuid();
        var crossCourseKey = $"exam-media/questions/{otherCourseId:D}/{Guid.NewGuid():N}.mp3";

        var storageMock = new Mock<IStorageService>(MockBehavior.Strict);
        var sttMock = new Mock<ISpeechToTextService>(MockBehavior.Strict);
        var handler = new TranscribeStimulusAudioCommandHandler(db, storageMock.Object, sttMock.Object);

        var result = await handler.Handle(
            new TranscribeStimulusAudioCommand(course.Id, lecturer.Id, UserRole.Lecturer, crossCourseKey),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("FORBIDDEN: INVALID_AUDIO_OBJECT_KEY:");

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<TranscribeStimulusAudioCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(result);
        var controller = CreateController(senderMock.Object, lecturer.Id, UserRole.Lecturer);

        var response = await controller.TranscribeStimulusAudio(
            new TranscribeStimulusAudioRequestDto(course.Id, crossCourseKey));

        var objectResult = response.Should().BeAssignableTo<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(StatusCodes.Status403Forbidden);
        var problem = objectResult.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions["errorCode"]?.ToString().Should().Be("INVALID_AUDIO_OBJECT_KEY");
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("/exam-media/questions/bad.mp3")]
    [InlineData("exam-media/questions/../secret.mp3")]
    [InlineData("exam-media\\questions\\bad.mp3")]
    [InlineData("other-prefix/file.mp3")]
    public async Task Handle_Rejects_MalformedOrTraversalAudioKey_With422(string badKey)
    {
        await using var db = CreateDbContext();
        var (course, lecturer, _) = SeedCourse(db, "ENT403", "ENT");

        var handler = new TranscribeStimulusAudioCommandHandler(
            db,
            Mock.Of<IStorageService>(),
            Mock.Of<ISpeechToTextService>());

        var result = await handler.Handle(
            new TranscribeStimulusAudioCommand(course.Id, lecturer.Id, UserRole.Lecturer, badKey),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("VALIDATION: INVALID_AUDIO_OBJECT_KEY:");

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<TranscribeStimulusAudioCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(result);
        var controller = CreateController(senderMock.Object, lecturer.Id, UserRole.Lecturer);

        var response = await controller.TranscribeStimulusAudio(
            new TranscribeStimulusAudioRequestDto(course.Id, badKey));

        var unprocessable = response.Should().BeOfType<UnprocessableEntityObjectResult>().Subject;
        unprocessable.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);
        var problem = unprocessable.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions["errorCode"]?.ToString().Should().Be("INVALID_AUDIO_OBJECT_KEY");
    }

    [Fact]
    public async Task Handle_Rejects_UnassignedLecturer_AndStudent_WithForbidden()
    {
        await using var db = CreateDbContext();
        var (course, _, _) = SeedCourse(db, "ENT403", "ENT");
        var outsider = new User
        {
            Id = Guid.NewGuid(),
            Email = "outsider@fpt.edu.vn",
            FullName = "Outsider",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student@fpt.edu.vn",
            FullName = "Student",
            Role = UserRole.Student,
            IsActive = true
        };
        db.Users.AddRange(outsider, student);
        await db.SaveChangesAsync();

        var key = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";
        var handler = new TranscribeStimulusAudioCommandHandler(db, Mock.Of<IStorageService>(), Mock.Of<ISpeechToTextService>());

        var outsiderRes = await handler.Handle(
            new TranscribeStimulusAudioCommand(course.Id, outsider.Id, UserRole.Lecturer, key),
            CancellationToken.None);
        outsiderRes.IsSuccess.Should().BeFalse();
        outsiderRes.Error.Should().StartWith("FORBIDDEN:");

        var studentRes = await handler.Handle(
            new TranscribeStimulusAudioCommand(course.Id, student.Id, UserRole.Student, key),
            CancellationToken.None);
        studentRes.IsSuccess.Should().BeFalse();
        studentRes.Error.Should().StartWith("FORBIDDEN:");
    }

    [Fact]
    public async Task Handle_ReturnsNotFound_WhenR2ObjectMissing_And413_WhenTooLarge_And422_WhenInvalidMagicBytes()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, _) = SeedCourse(db, "ENT403", "ENT");
        var key = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";

        // 1. Missing object -> 404
        var missingStorage = new Mock<IStorageService>();
        missingStorage.Setup(s => s.GetObjectMetadataAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync((StorageObjectMetadata?)null);
        var missingRes = await new TranscribeStimulusAudioCommandHandler(db, missingStorage.Object, Mock.Of<ISpeechToTextService>())
            .Handle(new TranscribeStimulusAudioCommand(course.Id, lecturer.Id, UserRole.Lecturer, key), CancellationToken.None);
        missingRes.IsSuccess.Should().BeFalse();
        missingRes.Error.Should().StartWith("NOT_FOUND: QUESTION_AUDIO_NOT_FOUND:");

        // 2. Oversized metadata -> 413
        var bigStorage = new Mock<IStorageService>();
        bigStorage.Setup(s => s.GetObjectMetadataAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(key, 26L * 1024 * 1024, "audio/mpeg", "etag", DateTime.UtcNow));
        var bigRes = await new TranscribeStimulusAudioCommandHandler(db, bigStorage.Object, Mock.Of<ISpeechToTextService>())
            .Handle(new TranscribeStimulusAudioCommand(course.Id, lecturer.Id, UserRole.Lecturer, key), CancellationToken.None);
        bigRes.IsSuccess.Should().BeFalse();
        bigRes.Error.Should().StartWith("PAYLOAD_TOO_LARGE:");

        // 3. Invalid magic bytes (PNG disguised as MP3) -> 422
        byte[] pngHeader = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        var badFormatStorage = new Mock<IStorageService>();
        badFormatStorage.Setup(s => s.GetObjectMetadataAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(key, pngHeader.Length, "audio/mpeg", "etag", DateTime.UtcNow));
        badFormatStorage.Setup(s => s.OpenReadStreamAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MemoryStream(pngHeader));
        var badFormatRes = await new TranscribeStimulusAudioCommandHandler(db, badFormatStorage.Object, Mock.Of<ISpeechToTextService>())
            .Handle(new TranscribeStimulusAudioCommand(course.Id, lecturer.Id, UserRole.Lecturer, key), CancellationToken.None);
        badFormatRes.IsSuccess.Should().BeFalse();
        badFormatRes.Error.Should().StartWith("VALIDATION: UNSUPPORTED_AUDIO_MEDIA_TYPE:");
    }

    [Fact]
    public async Task Handle_MapsStorageAndSttOutages_To503()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, _) = SeedCourse(db, "ENT403", "ENT");
        var key = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";

        var failingStorage = new Mock<IStorageService>();
        failingStorage.Setup(s => s.GetObjectMetadataAsync(key, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("R2 unreachable", null, HttpStatusCode.ServiceUnavailable));

        var storageOutage = await new TranscribeStimulusAudioCommandHandler(db, failingStorage.Object, Mock.Of<ISpeechToTextService>())
            .Handle(new TranscribeStimulusAudioCommand(course.Id, lecturer.Id, UserRole.Lecturer, key), CancellationToken.None);
        storageOutage.IsSuccess.Should().BeFalse();
        storageOutage.Error.Should().StartWith("STORAGE_UNAVAILABLE:");

        var okStorage = new Mock<IStorageService>();
        okStorage.Setup(s => s.GetObjectMetadataAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(key, ValidMp3Bytes.Length, "audio/mpeg", "etag", DateTime.UtcNow));
        okStorage.Setup(s => s.OpenReadStreamAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MemoryStream(ValidMp3Bytes));

        var failingStt = new Mock<ISpeechToTextService>();
        failingStt.Setup(s => s.TranscribeDetailedAsync(
                It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("STT down", null, HttpStatusCode.ServiceUnavailable));

        var sttOutage = await new TranscribeStimulusAudioCommandHandler(db, okStorage.Object, failingStt.Object)
            .Handle(new TranscribeStimulusAudioCommand(course.Id, lecturer.Id, UserRole.Lecturer, key), CancellationToken.None);
        sttOutage.IsSuccess.Should().BeFalse();
        sttOutage.Error.Should().StartWith("SERVICE_UNAVAILABLE: STT_UNAVAILABLE:");

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<TranscribeStimulusAudioCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(sttOutage);
        var controller = CreateController(senderMock.Object, lecturer.Id, UserRole.Lecturer);

        var response = await controller.TranscribeStimulusAudio(new TranscribeStimulusAudioRequestDto(course.Id, key));
        var objectResult = response.Should().BeAssignableTo<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(StatusCodes.Status503ServiceUnavailable);
        var problem = objectResult.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions["errorCode"]?.ToString().Should().Be("STT_UNAVAILABLE");
    }
}
