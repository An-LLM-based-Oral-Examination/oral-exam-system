using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using OralExamination.API.Hubs;
using OralExamination.API.Workers;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Commands.NextQuestion;
using OralExamination.Application.Features.Practice.Commands.StartPracticeSession;
using OralExamination.Application.Features.Practice.Commands.SubmitPracticeAnswer;
using OralExamination.Application.Features.Practice.Commands.SubmitPracticeBatch;
using OralExamination.Application.Features.Practice.Commands.UploadAudioPractice;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Application.Features.Practice.Queries.GetPracticeSession;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.UnitTests.TestSupport;
using Xunit;

namespace OralExamination.UnitTests.Features.Practice;

public sealed class EnglishPracticeM3Tests
{
    private sealed record SeededEnglishPracticeEnv(
        Course Course,
        User Student,
        Rubric Rubric,
        CourseQuestionType ClozeType,
        CourseQuestionType ReadingType,
        CourseQuestionType ListeningType,
        CourseQuestionType WritingType,
        CourseQuestionType RoleplayType,
        PracticeQuestion ClozeQuestion,
        PracticeQuestion ReadingQuestion,
        PracticeQuestion ListeningQuestion,
        PracticeQuestion WritingQuestion,
        PracticeQuestion Part4Question);

    private static OralExamDbContext CreateDbContext(string? dbName = null) =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"M3Practice_{Guid.NewGuid():N}")
            .Options);

    private static async Task<SeededEnglishPracticeEnv> SeedEnglishPracticeCourseAsync(
        OralExamDbContext db,
        string examInputMode = ExamInputMode.VoiceOnly)
    {
        var head = new User
        {
            Id = Guid.NewGuid(),
            Email = "head.m3@fpt.edu.vn",
            FullName = "Head M3",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student.m3@fpt.edu.vn",
            FullName = "Student M3",
            StudentCode = "SE190001",
            Role = UserRole.Student,
            IsActive = true
        };
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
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
            Name = "English 4",
            SemesterId = semester.Id,
            AcademicProgramId = program.Id,
            AcademicProgram = program,
            DepartmentHeadUserId = head.Id,
            ExamInputMode = examInputMode,
            TranscriptBufferSeconds = 60,
            IsActive = true
        };

        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "English 10.0 Rubric",
            TotalMaxScore = 10.0m,
            IsActive = true
        };
        rubric.Criteria =
        [
            new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Task Achievement", Description = "Addresses prompt", MaxScore = 2.5m, Weight = 0.25m, OrderIndex = 1 },
            new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Coherence & Cohesion", Description = "Logical flow", MaxScore = 2.5m, Weight = 0.25m, OrderIndex = 2 },
            new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Lexical Resource", Description = "Vocabulary range", MaxScore = 2.5m, Weight = 0.25m, OrderIndex = 3 },
            new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Grammatical Range & Accuracy", Description = "Grammar accuracy", MaxScore = 2.5m, Weight = 0.25m, OrderIndex = 4 }
        ];

        var clozeType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Part 1 Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var readingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READING_MULTI_ORAL", Name = "Part 2.1 Reading", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 2, IsActive = true, CreatedBy = head.Id };
        var listeningType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "LISTENING_SPEAKING", Name = "Part 2.2 Listening", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 3, IsActive = true, CreatedBy = head.Id };
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ENGLISH_WRITING", Name = "Part 3 Writing", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 4, IsActive = true, CreatedBy = head.Id };
        var roleplayType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Part 4 Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, DisplayOrder = 5, IsActive = true, CreatedBy = head.Id };

        var clozeQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = clozeType.Id,
            RubricId = rubric.Id,
            Title = "Part 1 Cloze Set",
            Content = "Fill in (1) r_____, (2) f_____, (3) s_____, (4) s_____, (5) p_____.",
            SampleAnswer = "[Key: (1) routine, (2) focus, (3) share, (4) stress, (5) progress] Students improve through routine and focus.",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            AuthoringConfigJson = "{\"partLabel\":\"Part 1\",\"allowTextInput\":true}",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        clozeQ.Items =
        [
            new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = clozeQ.Id, OrderIndex = 1, PromptText = "Blank (1): daily r_____", ExpectedAnswer = "routine", InternalWeight = 1.0000m },
            new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = clozeQ.Id, OrderIndex = 2, PromptText = "Blank (2): quiet f_____", ExpectedAnswer = "focus", InternalWeight = 1.0000m },
            new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = clozeQ.Id, OrderIndex = 3, PromptText = "Blank (3): s_____ ideas", ExpectedAnswer = "share", InternalWeight = 2.0000m },
            new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = clozeQ.Id, OrderIndex = 4, PromptText = "Blank (4): exam s_____", ExpectedAnswer = "stress", InternalWeight = 1.0000m },
            new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = clozeQ.Id, OrderIndex = 5, PromptText = "Blank (5): academic p_____", ExpectedAnswer = "progress", InternalWeight = 1.0000m }
        ];

        var readingQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = readingType.Id,
            RubricId = rubric.Id,
            Title = "Part 2.1 Reading",
            Content = "Universities blend lectures with workshops for active practice.",
            SampleAnswer = "Blended workshops combine preparation with active classroom case studies.",
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            AuthoringConfigJson = "{\"partLabel\":\"Part 2.1\",\"keepStimulusVisible\":true}",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        readingQ.Items =
        [
            new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = readingQ.Id, OrderIndex = 1, PromptText = "What formats are blended?", ExpectedAnswer = "Lectures and workshops.", InternalWeight = 1.0000m },
            new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = readingQ.Id, OrderIndex = 2, PromptText = "What do students practice?", ExpectedAnswer = "Active case studies.", InternalWeight = 2.0000m },
            new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = readingQ.Id, OrderIndex = 3, PromptText = "Why is it effective?", ExpectedAnswer = "Improves retention.", InternalWeight = 1.0000m }
        ];

        var listeningQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = listeningType.Id,
            RubricId = rubric.Id,
            Title = "Part 2.2 Listening",
            Content = "Listen to the campus announcement audio and answer the questions.",
            SampleAnswer = "REFERENCE_LISTENING_TRANSCRIPT: The English Speaking Club meets on Saturday at 9:00 AM in Room B204.",
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            AudioObjectKey = $"exam-media/questions/{course.Id:D}/practice-listening-ent403-01.mp3",
            AuthoringConfigJson = "{\"partLabel\":\"Part 2.2\",\"maxAudioPlays\":2}",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        listeningQ.Items =
        [
            new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = listeningQ.Id, OrderIndex = 1, PromptText = "Which club hosts the workshop?", ExpectedAnswer = "English Speaking Club", InternalWeight = 1.0000m },
            new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = listeningQ.Id, OrderIndex = 2, PromptText = "Which room hosts the workshop?", ExpectedAnswer = "Room B204", InternalWeight = 1.0000m }
        ];

        var writingQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = writingType.Id,
            RubricId = rubric.Id,
            Title = "Part 3 Writing",
            Content = "Write two paragraphs discussing pros and cons of online learning tools.",
            SampleAnswer = "Online learning tools offer flexibility, though excessive screen time reduces spontaneous interaction.",
            Difficulty = QuestionDifficulty.Hard,
            BloomLevel = BloomLevel.Analyze,
            AuthoringConfigJson = "{\"partLabel\":\"Part 3\",\"minWords\":150}",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var part4Q = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = roleplayType.Id,
            RubricId = rubric.Id,
            Title = "Part 4 Blocked Question",
            Content = "Roleplay scenario must never be drawn in MF-01.",
            SampleAnswer = new string('R', 60),
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        db.Users.AddRange(head, student);
        db.Semesters.Add(semester);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.Rubrics.Add(rubric);
        db.CourseQuestionTypes.AddRange(clozeType, readingType, listeningType, writingType, roleplayType);
        db.PracticeQuestions.AddRange(clozeQ, readingQ, listeningQ, writingQ, part4Q);
        await db.SaveChangesAsync();
        await StudentEnrollmentFixture.EnrollAsync(db, course.Id, student.Id);

        return new SeededEnglishPracticeEnv(
            course,
            student,
            rubric,
            clozeType,
            readingType,
            listeningType,
            writingType,
            roleplayType,
            clozeQ,
            readingQ,
            listeningQ,
            writingQ,
            part4Q);
    }

    [Fact(DisplayName = "M3-01: StartPracticeSession lọc đúng QuestionTypeIds, lưu SelectedQuestionTypeIdsJson, loại bỏ Part 4 và giấu ExpectedAnswer")]
    public async Task StartPracticeSession_FiltersQuestionTypes_ExcludesPart4_AndHydratesPresignedAudioWithoutExpectedAnswer()
    {
        await using var db = CreateDbContext();
        var env = await SeedEnglishPracticeCourseAsync(db);

        var storageMock = new Mock<IStorageService>();
        storageMock
            .Setup(s => s.CreatePresignedDownloadUrlAsync(
                env.ListeningQuestion.AudioObjectKey!,
                TimeSpan.FromMinutes(5),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StoragePresignedDownloadResult(
                "https://r2.private/presigned/listening-5m",
                env.ListeningQuestion.AudioObjectKey!,
                DateTime.UtcNow.AddMinutes(5)));

        var storageProvider = new ServiceCollection().AddSingleton(storageMock.Object).BuildServiceProvider();
        var handler = new StartPracticeSessionCommandHandler(db, storageProvider);

        // 1. Part 4 archetype rejected with PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK
        var part4Result = await handler.Handle(
            new StartPracticeSessionCommand(
                env.Student.Id,
                env.Course.Id,
                Difficulty: "easy",
                QuestionCount: 1,
                QuestionTypeIds: [env.RoleplayType.Id]),
            CancellationToken.None);
        part4Result.IsSuccess.Should().BeFalse();
        part4Result.Error.Should().Contain("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");

        // 2. Selecting ListeningType returns ListeningQuestion with Presigned AudioPreviewUrl & Items without ExpectedAnswer
        var listeningResult = await handler.Handle(
            new StartPracticeSessionCommand(
                env.Student.Id,
                env.Course.Id,
                Difficulty: null,
                QuestionCount: 1,
                QuestionTypeIds: [env.ListeningType.Id]),
            CancellationToken.None);

        listeningResult.IsSuccess.Should().BeTrue(listeningResult.Error);
        var qDto = listeningResult.Value!.Questions.Should().ContainSingle().Subject;
        qDto.QuestionId.Should().Be(env.ListeningQuestion.Id);
        qDto.QuestionTypeId.Should().Be(env.ListeningType.Id);
        qDto.QuestionTypeCode.Should().Be("LISTENING_SPEAKING");
        qDto.QuestionTypeName.Should().Be("Part 2.2 Listening");
        qDto.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        qDto.AudioPreviewUrl.Should().Be("https://r2.private/presigned/listening-5m");
        qDto.AuthoringConfigJson.Should().Be("{\"partLabel\":\"Part 2.2\",\"maxAudioPlays\":2}");
        qDto.Items.Should().HaveCount(2);
        qDto.Items!.Select(i => i.OrderIndex).Should().Equal(1, 2);

        // Never expose ExpectedAnswer or raw AudioObjectKey in serialized student JSON
        var json = JsonSerializer.Serialize(listeningResult.Value);
        json.Should().NotContain("English Speaking Club");
        json.Should().NotContain("Room B204");
        json.Should().NotContain("ExpectedAnswer");
        json.Should().NotContain("practice-listening-ent403-01.mp3");

        var savedSession = await db.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == listeningResult.Value.SessionId);
        savedSession.SelectedQuestionTypeIdsJson.Should().Contain(env.ListeningType.Id.ToString());

        // 3. Even without QuestionTypeIds, Part 4 questions are NEVER drawn
        for (int i = 0; i < 8; i++)
        {
            var anyEasy = await handler.Handle(
                new StartPracticeSessionCommand(env.Student.Id, env.Course.Id, Difficulty: "easy", QuestionCount: 1),
                CancellationToken.None);
            anyEasy.IsSuccess.Should().BeTrue(anyEasy.Error);
            anyEasy.Value!.Questions.Single().QuestionId.Should().NotBe(env.Part4Question.Id);
        }
    }

    [Fact(DisplayName = "M3-02: PracticeController ánh xạ PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK và INVALID_QUESTION_ITEM sang HTTP 422 ProblemDetails")]
    public async Task PracticeController_MapsPart4AndInvalidItemErrors_ToHttp422()
    {
        var studentId = Guid.NewGuid();
        var senderMock = new Mock<ISender>();
        senderMock
            .Setup(s => s.Send(It.IsAny<StartPracticeSessionCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<StartPracticeSessionResponse>.Failure(
                "UNPROCESSABLE: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK: Part 4 bị khóa."));
        senderMock
            .Setup(s => s.Send(It.IsAny<SubmitPracticeAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Guid>.Failure(
                "UNPROCESSABLE: INVALID_QUESTION_ITEM: QuestionItemId không hợp lệ."));

        var controller = new PracticeController(senderMock.Object)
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

        var startAction = await controller.StartSession(new StartPracticeSessionRequest(
            CourseId: Guid.NewGuid(),
            QuestionTypeIds: [Guid.NewGuid()]));
        var start422 = startAction.Should().BeOfType<UnprocessableEntityObjectResult>().Subject;
        var startProblem = start422.Value.Should().BeOfType<ProblemDetails>().Subject;
        startProblem.Status.Should().Be(422);
        startProblem.Extensions["errorCode"].Should().Be("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");

        var submitAction = await controller.SubmitAnswer(
            Guid.NewGuid(),
            new SubmitPracticeAnswerRequest(Guid.NewGuid(), studentId, "Answer", false, null, Guid.NewGuid(), "VOICE"));
        var submit422 = submitAction.Should().BeOfType<UnprocessableEntityObjectResult>().Subject;
        var submitProblem = submit422.Value.Should().BeOfType<ProblemDetails>().Subject;
        submitProblem.Status.Should().Be(422);
        submitProblem.Extensions["errorCode"].Should().Be("INVALID_QUESTION_ITEM");
    }

    [Fact(DisplayName = "M3-03: NextQuestion và GetPracticeSession giữ lọc QuestionTypeIds, loại Part 4, trả Items/AudioPreviewUrl và QuestionItemId/InputModality")]
    public async Task NextQuestion_And_GetPracticeSession_HydrateMetadata_AndRespectQuestionTypeFilter()
    {
        await using var db = CreateDbContext();
        var env = await SeedEnglishPracticeCourseAsync(db);

        var storageMock = new Mock<IStorageService>();
        storageMock
            .Setup(s => s.CreatePresignedDownloadUrlAsync(
                env.ListeningQuestion.AudioObjectKey!,
                TimeSpan.FromMinutes(5),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StoragePresignedDownloadResult(
                "https://r2.private/presigned/next-5m",
                env.ListeningQuestion.AudioObjectKey!,
                DateTime.UtcNow.AddMinutes(5)));

        var storageProvider = new ServiceCollection().AddSingleton(storageMock.Object).BuildServiceProvider();

        // Start session filtered to [ReadingType, ListeningType]
        var startHandler = new StartPracticeSessionCommandHandler(db, storageProvider);
        var startRes = await startHandler.Handle(
            new StartPracticeSessionCommand(
                env.Student.Id,
                env.Course.Id,
                Difficulty: "medium",
                QuestionCount: 1,
                QuestionTypeIds: [env.ReadingType.Id, env.ListeningType.Id]),
            CancellationToken.None);
        startRes.IsSuccess.Should().BeTrue(startRes.Error);

        var firstQId = startRes.Value!.Questions.Single().QuestionId;
        var expectedNextQId = firstQId == env.ReadingQuestion.Id ? env.ListeningQuestion.Id : env.ReadingQuestion.Id;

        var nextHandler = new NextQuestionCommandHandler(db, storageProvider);
        var nextRes = await nextHandler.Handle(
            new NextQuestionCommand(startRes.Value.SessionId, env.Student.Id),
            CancellationToken.None);

        nextRes.IsSuccess.Should().BeTrue(nextRes.Error);
        nextRes.Value!.HasMoreQuestions.Should().BeTrue();
        nextRes.Value.Question!.Id.Should().Be(expectedNextQId);
        nextRes.Value.Question.Items.Should().NotBeEmpty();

        // After both medium questions are drawn, NextQuestion must NOT fall back to Cloze/Writing/Part4
        var exhaustedRes = await nextHandler.Handle(
            new NextQuestionCommand(startRes.Value.SessionId, env.Student.Id),
            CancellationToken.None);
        exhaustedRes.IsSuccess.Should().BeTrue();
        exhaustedRes.Value!.HasMoreQuestions.Should().BeFalse();

        // Submit one item on ReadingQuestion & verify GetPracticeSession returns QuestionItemId + InputModality + AudioPreviewUrl
        var queueMock = new Mock<IGradingQueueChannel>();
        var readingItem1 = env.ReadingQuestion.Items.OrderBy(i => i.OrderIndex).First();
        var verifiedVoice = "Lectures and workshops combined.";
        TranscriptHelper.RegisterVerifiedTranscript(verifiedVoice, env.Student.Id);

        var submitRes = await new SubmitPracticeAnswerCommandHandler(db, queueMock.Object).Handle(
            new SubmitPracticeAnswerCommand(
                startRes.Value.SessionId,
                env.ReadingQuestion.Id,
                env.Student.Id,
                verifiedVoice,
                false,
                null,
                readingItem1.Id,
                "VOICE"),
            CancellationToken.None);
        submitRes.IsSuccess.Should().BeTrue(submitRes.Error);

        var detailRes = await new GetPracticeSessionQueryHandler(db, serviceProvider: storageProvider).Handle(
            new GetPracticeSessionQuery(startRes.Value.SessionId, env.Student.Id),
            CancellationToken.None);
        detailRes.IsSuccess.Should().BeTrue(detailRes.Error);
        detailRes.Value!.Questions.Should().HaveCount(2);
        var listeningDto = detailRes.Value.Questions.Single(q => q.QuestionId == env.ListeningQuestion.Id);
        listeningDto.AudioPreviewUrl.Should().Be("https://r2.private/presigned/next-5m");
        listeningDto.Items.Should().HaveCount(2);

        var ansDto = detailRes.Value.Answers.Should().ContainSingle().Subject;
        ansDto.QuestionItemId.Should().Be(readingItem1.Id);
        ansDto.InputModality.Should().Be("VOICE");
        ansDto.NeedsFollowUp.Should().BeFalse();
    }

    [Fact(DisplayName = "M3-04: SubmitPracticeAnswer thực thi đúng Modality (Cloze TEXT vượt VoiceOnly, Part 2 bắt buộc VOICE + QuestionItemId, Part 3 TEXT)")]
    public async Task SubmitPracticeAnswer_EnforcesArchetypeModalities_AndItemIds()
    {
        await using var db = CreateDbContext();
        var env = await SeedEnglishPracticeCourseAsync(db, ExamInputMode.VoiceOnly);
        var queueMock = new Mock<IGradingQueueChannel>();
        var submitHandler = new SubmitPracticeAnswerCommandHandler(db, queueMock.Object);

        var session = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = env.Course.Id,
            StudentId = env.Student.Id,
            PracticeMode = "per_question",
            Status = "in_progress",
            StartedAt = DateTime.UtcNow,
            LastActivityAt = DateTime.UtcNow
        };
        db.PracticeSessions.Add(session);
        await db.SaveChangesAsync();

        // 1. Part 1 Cloze with TEXT bypasses VoiceOnly and accepts single-word answer
        var clozeItem1 = env.ClozeQuestion.Items.OrderBy(i => i.OrderIndex).First();
        var clozeTextRes = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(
                session.Id,
                env.ClozeQuestion.Id,
                env.Student.Id,
                "routine",
                false,
                null,
                clozeItem1.Id,
                "TEXT"),
            CancellationToken.None);
        clozeTextRes.IsSuccess.Should().BeTrue(clozeTextRes.Error);

        // 2. Part 1 Cloze with VOICE on VoiceOnly course rejects unverified text, accepts verified STT
        var clozeItem2 = env.ClozeQuestion.Items.OrderBy(i => i.OrderIndex).Skip(1).First();
        var unverifiedClozeVoice = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(
                session.Id,
                env.ClozeQuestion.Id,
                env.Student.Id,
                "unverified_spoofed_text_focus",
                false,
                null,
                clozeItem2.Id,
                "VOICE"),
            CancellationToken.None);
        unverifiedClozeVoice.IsSuccess.Should().BeFalse();
        unverifiedClozeVoice.Error.Should().StartWith("VOICE_ONLY_MODE:");

        TranscriptHelper.RegisterVerifiedTranscript("focus", env.Student.Id);
        var verifiedClozeVoice = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(
                session.Id,
                env.ClozeQuestion.Id,
                env.Student.Id,
                "focus",
                false,
                null,
                clozeItem2.Id,
                "VOICE"),
            CancellationToken.None);
        verifiedClozeVoice.IsSuccess.Should().BeTrue(verifiedClozeVoice.Error);

        // 3. Part 2 STIMULUS_MULTI_ORAL rejects TEXT, rejects missing/invalid QuestionItemId, accepts multiple distinct items
        var readingItem1 = env.ReadingQuestion.Items.OrderBy(i => i.OrderIndex).First();
        var readingItem2 = env.ReadingQuestion.Items.OrderBy(i => i.OrderIndex).Skip(1).First();
        var readingTextReject = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(
                session.Id,
                env.ReadingQuestion.Id,
                env.Student.Id,
                "Typed answer",
                false,
                null,
                readingItem1.Id,
                "TEXT"),
            CancellationToken.None);
        readingTextReject.IsSuccess.Should().BeFalse();
        readingTextReject.Error.Should().StartWith("VOICE_ONLY_MODE:");

        TranscriptHelper.RegisterVerifiedTranscript("Lectures and workshops.", env.Student.Id);
        var readingMissingItem = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(
                session.Id,
                env.ReadingQuestion.Id,
                env.Student.Id,
                "Lectures and workshops.",
                false,
                null,
                QuestionItemId: null,
                InputModality: "VOICE"),
            CancellationToken.None);
        readingMissingItem.IsSuccess.Should().BeFalse();
        readingMissingItem.Error.Should().Contain("INVALID_QUESTION_ITEM");

        var readingWrongItem = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(
                session.Id,
                env.ReadingQuestion.Id,
                env.Student.Id,
                "Lectures and workshops.",
                false,
                null,
                QuestionItemId: clozeItem1.Id, // belongs to Cloze, not Reading!
                InputModality: "VOICE"),
            CancellationToken.None);
        readingWrongItem.IsSuccess.Should().BeFalse();
        readingWrongItem.Error.Should().Contain("INVALID_QUESTION_ITEM");

        var readingOk1 = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(
                session.Id,
                env.ReadingQuestion.Id,
                env.Student.Id,
                "Lectures and workshops.",
                false,
                null,
                readingItem1.Id,
                "VOICE"),
            CancellationToken.None);
        readingOk1.IsSuccess.Should().BeTrue(readingOk1.Error);

        TranscriptHelper.RegisterVerifiedTranscript("Active case studies.", env.Student.Id);
        var readingOk2 = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(
                session.Id,
                env.ReadingQuestion.Id,
                env.Student.Id,
                "Active case studies.",
                false,
                null,
                readingItem2.Id,
                "VOICE"),
            CancellationToken.None);
        readingOk2.IsSuccess.Should().BeTrue(readingOk2.Error);

        // Duplicate same item -> 409 CONFLICT
        var duplicateItem = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(
                session.Id,
                env.ReadingQuestion.Id,
                env.Student.Id,
                "Active case studies.",
                false,
                null,
                readingItem2.Id,
                "VOICE"),
            CancellationToken.None);
        duplicateItem.IsSuccess.Should().BeFalse();
        duplicateItem.Error.Should().StartWith("CONFLICT:");

        // 4. Part 3 TEXT_WRITING rejects VOICE and accepts TEXT bypassing VoiceOnly
        var writingVoiceReject = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(
                session.Id,
                env.WritingQuestion.Id,
                env.Student.Id,
                "Spoken essay",
                false,
                null,
                null,
                "VOICE"),
            CancellationToken.None);
        writingVoiceReject.IsSuccess.Should().BeFalse();
        writingVoiceReject.Error.Should().Contain("INVALID_INPUT_MODALITY");

        var writingTextOk = await submitHandler.Handle(
            new SubmitPracticeAnswerCommand(
                session.Id,
                env.WritingQuestion.Id,
                env.Student.Id,
                "Online learning tools offer flexibility while reducing face-to-face speaking practice.",
                false,
                null,
                null,
                "TEXT"),
            CancellationToken.None);
        writingTextOk.IsSuccess.Should().BeTrue(writingTextOk.Error);

        var savedCloze = await db.PracticeAnswers.AsNoTracking().SingleAsync(a => a.Id == clozeTextRes.Value);
        savedCloze.InputModality.Should().Be("TEXT");
        savedCloze.QuestionItemId.Should().Be(clozeItem1.Id);

        var savedWriting = await db.PracticeAnswers.AsNoTracking().SingleAsync(a => a.Id == writingTextOk.Value);
        savedWriting.InputModality.Should().Be("TEXT");

        queueMock.Verify(q => q.EnqueueAsync(It.Is<GradingTask>(t =>
            t.AnswerId == savedCloze.Id &&
            t.QuestionItemId == clozeItem1.Id &&
            t.InputModality == "TEXT"), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact(DisplayName = "M3-05: SubmitPracticeBatch hỗ trợ nộp nhiều item cho Part 2 và hỗn hợp Cloze TEXT + Writing TEXT")]
    public async Task SubmitPracticeBatch_SupportsMultiItemStimulus_AndMixedEnglishModalities()
    {
        await using var db = CreateDbContext();
        var env = await SeedEnglishPracticeCourseAsync(db, ExamInputMode.VoiceOnly);

        var session = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = env.Course.Id,
            StudentId = env.Student.Id,
            PracticeMode = "full_session",
            Status = "in_progress",
            StartedAt = DateTime.UtcNow,
            LastActivityAt = DateTime.UtcNow,
            SelectedQuestionIds = [env.ClozeQuestion.Id, env.ReadingQuestion.Id, env.WritingQuestion.Id]
        };
        db.PracticeSessions.Add(session);
        await db.SaveChangesAsync();

        var rItems = env.ReadingQuestion.Items.OrderBy(i => i.OrderIndex).ToList();
        var v1 = "Lectures and workshops.";
        var v2 = "Case studies in class.";
        TranscriptHelper.RegisterVerifiedTranscript(v1, env.Student.Id);
        TranscriptHelper.RegisterVerifiedTranscript(v2, env.Student.Id);

        var enqueued = new List<GradingTask>();
        var queueMock = new Mock<IGradingQueueChannel>();
        queueMock.Setup(q => q.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()))
            .Callback<GradingTask, CancellationToken>((t, _) => enqueued.Add(t))
            .Returns(ValueTask.CompletedTask);

        var batchRes = await new SubmitPracticeBatchCommandHandler(db, queueMock.Object).Handle(
            new SubmitPracticeBatchCommand(
                session.Id,
                env.Student.Id,
                [
                    new BatchAnswerDto(env.ClozeQuestion.Id, "routine, focus, share, stress, progress", false, null, null, "TEXT"),
                    new BatchAnswerDto(env.ReadingQuestion.Id, v1, false, null, rItems[0].Id, "VOICE"),
                    new BatchAnswerDto(env.ReadingQuestion.Id, v2, false, null, rItems[1].Id, "VOICE"),
                    // rItems[2] intentionally omitted -> auto-padded as skipped VOICE 0.0m!
                    new BatchAnswerDto(env.WritingQuestion.Id, "Two balanced paragraphs about online tools.", false, null, null, "TEXT")
                ]),
            CancellationToken.None);

        batchRes.IsSuccess.Should().BeTrue(batchRes.Error);

        var savedAnswers = await db.PracticeAnswers.AsNoTracking().Where(a => a.SessionId == session.Id).ToListAsync();
        savedAnswers.Should().HaveCount(5); // 1 cloze + 3 reading items (2 submitted + 1 padded) + 1 writing
        savedAnswers.Single(a => a.QuestionId == env.ClozeQuestion.Id).InputModality.Should().Be("TEXT");
        savedAnswers.Single(a => a.QuestionId == env.WritingQuestion.Id).InputModality.Should().Be("TEXT");
        savedAnswers.Single(a => a.QuestionItemId == rItems[2].Id).Status.Should().Be("graded");
        enqueued.Should().HaveCount(4);
    }

    [Fact(DisplayName = "M3-06: ClozeAnswerGradingHelper chấm xác định single-blank và full-passage theo InternalWeight (0 Azure PA1)")]
    public void ClozeAnswerGradingHelper_EvaluatesSingleAndMultiBlanks_Proportionally()
    {
        var q = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            SampleAnswer = "[Key: (1) routine, (2) focus, (3) share, (4) twenty, (5) progress]",
            Items =
            [
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "B1", ExpectedAnswer = "routine", InternalWeight = 1.0m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "B2", ExpectedAnswer = "focus", InternalWeight = 1.0m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 3, PromptText = "B3", ExpectedAnswer = "share", InternalWeight = 2.0m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 4, PromptText = "B4", ExpectedAnswer = "20", InternalWeight = 1.0m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 5, PromptText = "B5", ExpectedAnswer = "progress", InternalWeight = 1.0m }
            ]
        };

        // 1. Single blank TEXT exact & wrong
        var singleOk = ClozeAnswerGradingHelper.Evaluate(q, q.Items.First(), "  Routine. ", "TEXT");
        singleOk.Score.Should().Be(10.0m);
        singleOk.CorrectCount.Should().Be(1);

        // 2. Single blank VOICE with spoken ordinal filler & number normalization ("number four twenty")
        var item4 = q.Items.Single(i => i.OrderIndex == 4);
        var singleVoiceNum = ClozeAnswerGradingHelper.Evaluate(q, item4, "uh blank four twenty", "VOICE");
        singleVoiceNum.Score.Should().Be(10.0m);

        // 3. Full-passage numbered TEXT with blank 3 (weight 2/6) wrong -> 4/6 weight = 6.67
        var multiText = ClozeAnswerGradingHelper.Evaluate(
            q,
            null,
            "(1) routine, (2) focus, (3) wrong, (4) twenty, (5) progress",
            "TEXT");
        multiText.CorrectCount.Should().Be(4);
        multiText.TotalCount.Should().Be(5);
        multiText.Score.Should().Be(6.67m);

        // 4. Full-passage VOICE read-aloud continuous passage -> ordered match 5/5 = 10.0
        var voicePassage = ClozeAnswerGradingHelper.Evaluate(
            q,
            null,
            "Students build a daily routine and keep quiet focus to share ideas for twenty minutes and see progress.",
            "VOICE");
        voicePassage.CorrectCount.Should().Be(5);
        voicePassage.Score.Should().Be(10.0m);
    }

    [Fact(DisplayName = "M3-07: GradingQueueWorker chấm Cloze (0 LLM/0 Azure), StimulusMultiOral (ngữ liệu + item, chặn follow-up) và Writing (TextRubric, 0 STT)")]
    public async Task GradingQueueWorker_ProcessGradingTask_HandlesClozeStimulusAndWriting_WithoutAzurePa1()
    {
        var dbName = $"M3Worker_{Guid.NewGuid():N}";
        await using var seedDb = CreateDbContext(dbName);
        var env = await SeedEnglishPracticeCourseAsync(seedDb, ExamInputMode.VoiceOnly);

        var session = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = env.Course.Id,
            StudentId = env.Student.Id,
            PracticeMode = "per_question",
            Status = "in_progress",
            StartedAt = DateTime.UtcNow,
            LastActivityAt = DateTime.UtcNow
        };

        var clozeAns = new PracticeAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = env.ClozeQuestion.Id,
            StudentId = env.Student.Id,
            OrderIndex = 1,
            AnswerText = "(1) routine, (2) focus, (3) share, (4) stress, (5) progress",
            InputModality = "TEXT",
            Status = "pending"
        };

        var lItem1 = env.ListeningQuestion.Items.OrderBy(i => i.OrderIndex).First();
        var listeningAns = new PracticeAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = env.ListeningQuestion.Id,
            QuestionItemId = lItem1.Id,
            StudentId = env.Student.Id,
            OrderIndex = 2,
            AnswerText = "The English Speaking Club hosts it.",
            InputModality = "VOICE",
            Status = "pending"
        };

        var writingAns = new PracticeAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = env.WritingQuestion.Id,
            StudentId = env.Student.Id,
            OrderIndex = 3,
            AnswerText = "Online learning tools provide flexibility and replayable listening practice, although excessive screen use can reduce spontaneous conversation.",
            InputModality = "TEXT",
            Status = "pending"
        };

        seedDb.PracticeSessions.Add(session);
        seedDb.PracticeAnswers.AddRange(clozeAns, listeningAns, writingAns);
        await seedDb.SaveChangesAsync();

        var capturedAiRequests = new List<AiGradingRequest>();
        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Callback<AiGradingRequest, CancellationToken>((req, _) => capturedAiRequests.Add(req))
            .ReturnsAsync((AiGradingRequest req, CancellationToken _) => new AiGradingResult
            {
                // Return borderline score 6.0 with FollowUpPrompt to verify M3 suppresses follow-up for Stimulus & Writing!
                Score = 6.0m,
                ConfidenceScore = 0.90m,
                Feedback = "Good response.",
                CotTrace = "Evaluated.",
                FollowUpPrompt = "Should be suppressed!",
                Details = req.Criteria.Select(c => new GradingDetailDto
                {
                    CriterionId = c.Id,
                    Score = 1.5m,
                    Comment = "Solid"
                }).ToList()
            });

        var clientMock = new Mock<IPracticeClient>();
        var clientsMock = new Mock<IHubClients<IPracticeClient>>();
        clientsMock.Setup(c => c.Group(It.IsAny<string>())).Returns(clientMock.Object);
        var hubMock = new Mock<IHubContext<PracticeHub, IPracticeClient>>();
        hubMock.Setup(h => h.Clients).Returns(clientsMock.Object);

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
        services.AddSingleton(aiMock.Object);
        await using var sp = services.BuildServiceProvider();

        var worker = new GradingQueueWorker(
            Mock.Of<IGradingQueueChannel>(),
            sp,
            hubMock.Object,
            NullLogger<GradingQueueWorker>.Instance);

        var processMethod = typeof(GradingQueueWorker).GetMethod(
            "ProcessGradingTaskAsync",
            System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!;

        // 1. Cloze -> 0 LLM calls, score 10.0, NeedsFollowUp = false
        await (Task)processMethod.Invoke(worker,
        [
            new GradingTask
            {
                AnswerId = clozeAns.Id,
                SessionId = session.Id,
                QuestionId = env.ClozeQuestion.Id,
                StudentId = env.Student.Id,
                AnswerText = clozeAns.AnswerText,
                InputModality = "TEXT"
            },
            CancellationToken.None
        ])!;
        capturedAiRequests.Should().BeEmpty("ORAL_CLOZE_READ_ALOUD must grade deterministically without LLM or Azure PA1");

        // 2. Listening item -> LLM receives parent stimulus + listening transcript + item PromptText + ExpectedAnswer, no follow-up
        await (Task)processMethod.Invoke(worker,
        [
            new GradingTask
            {
                AnswerId = listeningAns.Id,
                SessionId = session.Id,
                QuestionId = env.ListeningQuestion.Id,
                QuestionItemId = lItem1.Id,
                StudentId = env.Student.Id,
                AnswerText = listeningAns.AnswerText,
                InputModality = "VOICE"
            },
            CancellationToken.None
        ])!;

        capturedAiRequests.Should().HaveCount(1);
        capturedAiRequests[0].QuestionContent.Should().Contain(env.ListeningQuestion.Content);
        capturedAiRequests[0].QuestionContent.Should().Contain(lItem1.PromptText);
        capturedAiRequests[0].SampleAnswer.Should().Contain(lItem1.ExpectedAnswer);
        capturedAiRequests[0].SampleAnswer.Should().Contain("REFERENCE_LISTENING_TRANSCRIPT");

        // 3. Writing -> LLM receives TextRubric + TEXT_WRITING, no follow-up
        await (Task)processMethod.Invoke(worker,
        [
            new GradingTask
            {
                AnswerId = writingAns.Id,
                SessionId = session.Id,
                QuestionId = env.WritingQuestion.Id,
                StudentId = env.Student.Id,
                AnswerText = writingAns.AnswerText,
                InputModality = "TEXT"
            },
            CancellationToken.None
        ])!;

        capturedAiRequests.Should().HaveCount(2);
        capturedAiRequests[1].GradingMode.Should().Be(SlotGradingMode.TextRubric);
        capturedAiRequests[1].QuestionArchetype.Should().Be(QuestionArchetype.TextWriting);

        await using var verifyDb = CreateDbContext(dbName);
        var evals = await verifyDb.AiEvaluations.AsNoTracking().ToListAsync();
        evals.Should().HaveCount(3);
        evals.Should().OnlyContain(e => e.FollowUpPrompt == null);
        evals.Single(e => e.PracticeAnswerId == clozeAns.Id).TotalScore.Should().Be(10.0m);

        clientMock.Verify(c => c.ReceiveGradingResult(It.Is<PracticeAnswerDetailDto>(d =>
            d.AnswerId == listeningAns.Id &&
            d.QuestionItemId == lItem1.Id &&
            d.InputModality == "VOICE" &&
            !d.NeedsFollowUp)), Times.Once);
    }

    [Fact(DisplayName = "M3-08: UploadAudioPractice chỉ chạy STT trên RAM (Zero-R2, 0 Azure PA1)")]
    public async Task UploadAudioPractice_UsesRamSttOnly_ZeroR2_ZeroAzurePa1()
    {
        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(s => s.TranscribeDetailedAsync(
                It.IsAny<Stream>(),
                It.IsAny<string>(),
                It.IsAny<string?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult("focus", "focus", "CloudflareWhisper", false, null, 0.94));
        sttMock.Setup(s => s.NormalizeTranscript("focus")).Returns("focus");

        var handler = new UploadAudioPracticeCommandHandler(sttMock.Object);
        using var audioStream = new MemoryStream([0x1A, 0x45, 0xDF, 0xA3, 0x01, 0x02]);
        var res = await handler.Handle(
            new UploadAudioPracticeCommand(audioStream, "cloze.webm", "audio/webm", null, SpeechCourseLanguage.EnglishHint, Guid.NewGuid()),
            CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value!.Transcript.Should().Be("focus");
        // Handler depends only on ISpeechToTextService (+ optional IApplicationDbContext): zero IStorageService / IPronunciationAssessmentService calls.
        sttMock.Verify(s => s.TranscribeDetailedAsync(
            It.IsAny<Stream>(),
            "cloze.webm",
            SpeechCourseLanguage.EnglishHint,
            It.IsAny<CancellationToken>()), Times.Once);
    }
}
