using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.Commands.BatchApproveQuestions;
using OralExamination.Application.Features.QuestionBank.Commands.BatchSubmitQuestionsForReview;
using OralExamination.Application.Features.QuestionBank.Commands.CreateDraftQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.MutateQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.ReviewQuestionDecision;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestionAudioPreviewUrl;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestionById;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestions;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.QuestionBank;

public sealed class EnglishPracticeBankM2Tests
{
    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"M2PracticeBank_{Guid.NewGuid():N}")
            .Options);

    private static RubricDraftDto ValidRubric(string name = "English Rubric 10.0") =>
        new(name, "Assessment rubric", 10.00m,
        [
            new("Content & Accuracy", 6.00m, 0.60m, BloomLevel.Understand, "Clear and relevant ideas", 1),
            new("Delivery & Vocabulary", 4.00m, 0.40m, BloomLevel.Apply, "Appropriate vocabulary", 2)
        ]);

    private static string ValidKey(Guid courseId) =>
        $"exam-media/questions/{courseId:D}/0123456789abcdef0123456789abcdef.mp3";

    private static List<ExamQuestionItemInput> FiveClozeItems() =>
    [
        new(1, "routine", "routine", "Accept exact word", 1.00m),
        new(2, "focus", "focus", "Accept exact word", 1.00m),
        new(3, "share", "share", "Accept exact word", 1.00m),
        new(4, "stress", "stress", "Accept exact word", 1.00m),
        new(5, "progress", "progress", "Accept exact word", 1.00m)
    ];

    private static string ValidClozeSampleAnswer() =>
        "[Key: (1) routine, (2) focus, (3) share, (4) stress, (5) progress] " +
        "Students improve by building a daily routine and staying focused during study sessions.";

    private static async Task<(
        User Head,
        User Lecturer,
        User OtherLecturer,
        Course Course,
        CourseQuestionType ClozeType,
        CourseQuestionType ReadingType,
        CourseQuestionType ListeningType,
        CourseQuestionType WritingType,
        CourseQuestionType RoleplayType,
        CourseQuestionType ReproductionType,
        CourseQuestionType AudioPromptType)> SeedEnglishCourseAsync(OralExamDbContext db)
    {
        var head = new User { Id = Guid.NewGuid(), Email = "head.m2@fpt.edu.vn", FullName = "Head M2", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.m2@fpt.edu.vn", FullName = "Lecturer M2", Role = UserRole.Lecturer, IsActive = true };
        var otherLecturer = new User { Id = Guid.NewGuid(), Email = "other.m2@fpt.edu.vn", FullName = "Other Lecturer", Role = UserRole.Lecturer, IsActive = true };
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
            Name = "English 4",
            SemesterId = sem.Id,
            AcademicProgramId = program.Id,
            AcademicProgram = program,
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };

        var clozeType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Part 1 Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var readingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READING_MULTI_ORAL", Name = "Part 2.1 Reading", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 2, IsActive = true, CreatedBy = head.Id };
        var listeningType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "LISTENING_SPEAKING", Name = "Part 2.2 Listening", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 3, IsActive = true, CreatedBy = head.Id };
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ENGLISH_WRITING", Name = "Part 3 Writing", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 4, IsActive = true, CreatedBy = head.Id };
        var roleplayType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Part 4 Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, DisplayOrder = 5, IsActive = true, CreatedBy = head.Id };
        var reproductionType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_REPRODUCTION", Name = "Part 4 Reproduction", ArchetypeCode = QuestionArchetype.OralReproduction, DisplayOrder = 6, IsActive = true, CreatedBy = head.Id };
        var audioPromptType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AUDIO_QA", Name = "Part 4 Audio Q&A", ArchetypeCode = QuestionArchetype.AudioPromptOral, DisplayOrder = 7, IsActive = true, CreatedBy = head.Id };

        db.Users.AddRange(head, lecturer, otherLecturer);
        db.Semesters.Add(sem);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseQuestionTypes.AddRange(clozeType, readingType, listeningType, writingType, roleplayType, reproductionType, audioPromptType);
        db.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = head.Id,
            SemesterId = sem.Id,
            IsActive = true
        });
        await db.SaveChangesAsync();

        return (head, lecturer, otherLecturer, course, clozeType, readingType, listeningType, writingType, roleplayType, reproductionType, audioPromptType);
    }

    [Theory]
    [InlineData("AI_ROLEPLAY")]
    [InlineData("ORAL_REPRODUCTION")]
    [InlineData("AUDIO_QA")]
    public async Task CreateDraft_Mutate_And_BatchApprove_RejectPart4ArchetypesInPracticeBank_With422(string part4Code)
    {
        await using var db = CreateDb();
        var (head, lecturer, _, course, clozeType, _, _, _, roleplayType, reproductionType, audioPromptType) = await SeedEnglishCourseAsync(db);

        var part4TypeId = part4Code switch
        {
            "AI_ROLEPLAY" => roleplayType.Id,
            "ORAL_REPRODUCTION" => reproductionType.Id,
            _ => audioPromptType.Id
        };

        var createHandler = new CreateDraftQuestionCommandHandler(db);
        var createPart4Res = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id,
            lecturer.Id,
            "Part 4 blocked",
            "Should be rejected in practice bank",
            new string('S', 60),
            ["Point 1"],
            QuestionDifficulty.Medium,
            BloomLevel.Apply,
            QuestionSource.Manual,
            UsageScope.Practice,
            false,
            null,
            ValidRubric(),
            QuestionTypeId: part4TypeId), CancellationToken.None);

        createPart4Res.IsSuccess.Should().BeFalse();
        createPart4Res.Error.Should().Contain("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");

        // Create a valid Cloze practice draft, then attempt to mutate to Part 4 -> rejected
        var validClozeRes = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id,
            lecturer.Id,
            "Valid Part 1 Cloze",
            "Fill in (1) r_____, (2) f_____, (3) s_____, (4) s_____, (5) p_____.",
            ValidClozeSampleAnswer(),
            ["routine"],
            QuestionDifficulty.Easy,
            BloomLevel.Understand,
            QuestionSource.Manual,
            UsageScope.Practice,
            false,
            null,
            ValidRubric(),
            QuestionTypeId: clozeType.Id,
            Items: FiveClozeItems()), CancellationToken.None);

        validClozeRes.IsSuccess.Should().BeTrue(validClozeRes.Error);

        var mutateRes = await new MutateQuestionCommandHandler(db).Handle(new MutateQuestionCommand(
            validClozeRes.Value,
            lecturer.Id,
            UserRole.Lecturer,
            QuestionMutationKind.Update,
            new UpdateQuestionDraftDto(
                "Mutate to Part 4",
                "Updated content",
                new string('M', 60),
                ["Point"],
                QuestionDifficulty.Medium,
                BloomLevel.Apply,
                ValidRubric(),
                null,
                QuestionTypeId: part4TypeId)), CancellationToken.None);

        mutateRes.IsSuccess.Should().BeFalse();
        mutateRes.Error.Should().Contain("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");

        // BatchApprove rejects Part 4 and controller maps to HTTP 422 with errorCode
        var batchRes = await new BatchApproveQuestionsCommandHandler(db).Handle(new BatchApproveQuestionsCommand(
            course.Id,
            head.Id,
            [
                new ApprovedQuestionItemDto(
                    "Batch Part 4",
                    "Content",
                    QuestionDifficulty.Medium,
                    BloomLevel.Apply,
                    UsageScope.Practice,
                    QuestionSource.AiGenerated,
                    new string('A', 60),
                    ["P1"],
                    false,
                    null,
                    ValidRubric(),
                    QuestionTypeId: part4TypeId)
            ]), CancellationToken.None);

        batchRes.IsSuccess.Should().BeFalse();
        batchRes.Error.Should().Contain("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<BatchApproveQuestionsCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(batchRes);
        var ctrl = new QuestionsController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, head.Id.ToString()),
                        new Claim(ClaimTypes.Role, UserRole.DepartmentHead)
                    ], "TestAuth"))
                }
            }
        };
        var ctrlAction = (await ctrl.BatchApprove(new BatchApproveQuestionsRequestDto(course.Id, [])))
            .Should().BeOfType<UnprocessableEntityObjectResult>().Subject;
        var problem = ctrlAction.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Status.Should().Be(422);
        problem.Extensions["errorCode"].Should().Be("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");
    }

    [Fact]
    public async Task CreateDraft_EnforcesEnglishQuestionType_PublicUrlRejection_ListeningAudio_ClozeAndWritingRules()
    {
        await using var db = CreateDb();
        var (_, lecturer, _, course, clozeType, readingType, listeningType, writingType, _, _, _) = await SeedEnglishCourseAsync(db);
        var handler = new CreateDraftQuestionCommandHandler(db);

        // 1. Missing QuestionTypeId on English practice -> QUESTION_TYPE_REQUIRED
        var missingTypeRes = await handler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Missing Type", "Content", new string('A', 60), ["K"],
            QuestionDifficulty.Medium, BloomLevel.Understand, QuestionSource.Manual, UsageScope.Practice,
            false, null, ValidRubric(), QuestionTypeId: null), CancellationToken.None);
        missingTypeRes.IsSuccess.Should().BeFalse();
        missingTypeRes.Error.Should().Contain("QUESTION_TYPE_REQUIRED");

        // 2. Public http(s):// AudioObjectKey rejected
        var publicUrlRes = await handler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Public URL", "Content", new string('A', 60), ["K"],
            QuestionDifficulty.Medium, BloomLevel.Understand, QuestionSource.Manual, UsageScope.Practice,
            false, null, ValidRubric(), QuestionTypeId: listeningType.Id,
            AudioObjectKey: "https://public.example.com/audio.mp3",
            Items: [new(1, "Q1?", "Answer 1", null, 1.00m)]), CancellationToken.None);
        publicUrlRes.IsSuccess.Should().BeFalse();
        publicUrlRes.Error.Should().Contain("INVALID_AUDIO_OBJECT_KEY");

        // 3. LISTENING_SPEAKING without AudioObjectKey -> STIMULUS_AUDIO_REQUIRED
        var missingAudioRes = await handler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Listening No Audio", "Content", new string('A', 60), ["K"],
            QuestionDifficulty.Medium, BloomLevel.Understand, QuestionSource.Manual, UsageScope.Practice,
            false, null, ValidRubric(), QuestionTypeId: listeningType.Id,
            AudioObjectKey: null,
            Items: [new(1, "Q1?", "Answer 1", null, 1.00m)]), CancellationToken.None);
        missingAudioRes.IsSuccess.Should().BeFalse();
        missingAudioRes.Error.Should().Contain("STIMULUS_AUDIO_REQUIRED");

        // 4. TEXT_WRITING with HasFollowUp = true -> rejected
        var writingFollowUpRes = await handler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Writing FollowUp", "Write an essay.", new string('W', 60), ["K"],
            QuestionDifficulty.Hard, BloomLevel.Analyze, QuestionSource.Manual, UsageScope.Practice,
            true, "Why?", ValidRubric(), QuestionTypeId: writingType.Id), CancellationToken.None);
        writingFollowUpRes.IsSuccess.Should().BeFalse();
        writingFollowUpRes.Error.Should().Contain("ARCHETYPE_FOLLOW_UP_FORBIDDEN");

        // 5. ORAL_CLOZE_READ_ALOUD with mismatched [Key: ...] -> rejected
        var badClozeRes = await handler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Bad Cloze", "Passage", "[Key: (1) wrong, (2) focus, (3) share, (4) stress, (5) progress] extra words to reach fifty chars.", ["K"],
            QuestionDifficulty.Easy, BloomLevel.Understand, QuestionSource.Manual, UsageScope.Practice,
            false, null, ValidRubric(), QuestionTypeId: clozeType.Id, Items: FiveClozeItems()), CancellationToken.None);
        badClozeRes.IsSuccess.Should().BeFalse();
        badClozeRes.Error.Should().Contain("INVALID_CLOZE_KEY");

        // 6. STIMULUS_MULTI_ORAL (Reading) without items -> rejected
        var readingNoItemsRes = await handler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Reading Empty Items", "Passage", new string('R', 60), ["K"],
            QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, UsageScope.Practice,
            false, null, ValidRubric(), QuestionTypeId: readingType.Id, Items: []), CancellationToken.None);
        readingNoItemsRes.IsSuccess.Should().BeFalse();
        readingNoItemsRes.Error.Should().Contain("INVALID_QUESTION_ITEMS");
    }

    [Fact]
    public async Task PracticeQuestion_FullCrud_Filter_Detail_PresignedAudio_And_ItemReference409()
    {
        await using var db = CreateDb();
        var (head, lecturer, otherLecturer, course, clozeType, readingType, listeningType, _, _, _, _) = await SeedEnglishCourseAsync(db);
        var audioKey = ValidKey(course.Id);

        // Create Listening Practice Question with 5 items and private R2 audio key
        var listeningItems = Enumerable.Range(1, 5)
            .Select(i => new ExamQuestionItemInput(i, $"Listening Q{i}?", $"Listening A{i}", $"Note {i}", 1.00m))
            .ToList();

        var createHandler = new CreateDraftQuestionCommandHandler(db);
        var createdListening = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id,
            lecturer.Id,
            "Part 2.2 Listening Campus Tour",
            "Listen carefully and answer 5 questions.",
            new string('L', 80),
            ["Time", "Room"],
            QuestionDifficulty.Medium,
            BloomLevel.Apply,
            QuestionSource.Manual,
            UsageScope.Practice,
            false,
            null,
            ValidRubric(),
            QuestionTypeId: listeningType.Id,
            AudioObjectKey: audioKey,
            AuthoringConfigJson: "{\"maxAudioPlays\":2,\"allowNotepad\":true}",
            Items: listeningItems), CancellationToken.None);

        createdListening.IsSuccess.Should().BeTrue(createdListening.Error);
        var qId = createdListening.Value;

        // Also create a Reading question to test questionTypeId + archetypeCode filters
        var createdReading = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id,
            lecturer.Id,
            "Part 2.1 Reading Academic",
            "Read the passage.",
            new string('R', 80),
            ["Main idea"],
            QuestionDifficulty.Medium,
            BloomLevel.Apply,
            QuestionSource.Manual,
            UsageScope.Practice,
            false,
            null,
            ValidRubric(),
            QuestionTypeId: readingType.Id,
            Items: [new(1, "Q1?", "A1", null, 1.00m)]), CancellationToken.None);
        createdReading.IsSuccess.Should().BeTrue(createdReading.Error);

        // Submit & Approve Listening question
        var submitRes = await new BatchSubmitQuestionsForReviewCommandHandler(db).Handle(
            new BatchSubmitQuestionsForReviewCommand(course.Id, lecturer.Id, [qId], "Ready for review"), CancellationToken.None);
        submitRes.IsSuccess.Should().BeTrue(submitRes.Error);

        var approveRes = await new ReviewQuestionDecisionCommandHandler(db).Handle(
            new ReviewQuestionDecisionCommand(qId, head.Id, ApprovalStatus.Approved, "Approved", UsageScope.Practice),
            CancellationToken.None);
        approveRes.IsSuccess.Should().BeTrue(approveRes.Error);

        // GetQuestions(usageScope=practice&questionTypeId=listeningType.Id&archetypeCode=STIMULUS_MULTI_ORAL)
        var listRes = await new GetQuestionsQueryHandler(db).Handle(
            new GetQuestionsQuery(
                CourseId: course.Id,
                UsageScope: "practice",
                ActorId: lecturer.Id,
                ActorRole: UserRole.Lecturer,
                QuestionTypeId: listeningType.Id,
                ArchetypeCode: QuestionArchetype.StimulusMultiOral),
            CancellationToken.None);

        listRes.IsSuccess.Should().BeTrue(listRes.Error);
        var summary = listRes.Value.Items.Should().ContainSingle().Subject;
        summary.Id.Should().Be(qId);
        summary.QuestionTypeId.Should().Be(listeningType.Id);
        summary.QuestionTypeCode.Should().Be("LISTENING_SPEAKING");
        summary.QuestionTypeName.Should().Be("Part 2.2 Listening");
        summary.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        summary.HasAudio.Should().BeTrue();
        summary.AudioObjectKey.Should().Be(audioKey);
        summary.ItemCount.Should().Be(5);

        // GetQuestionById with IStorageService returns Presigned 5-minute AudioPreviewUrl & Items[]
        var expectedExpires = DateTime.UtcNow.AddMinutes(5);
        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.CreatePresignedDownloadUrlAsync(audioKey, TimeSpan.FromMinutes(5), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StoragePresignedDownloadResult($"https://r2.private/presigned/{qId}", audioKey, expectedExpires));

        var detailRes = await new GetQuestionByIdQueryHandler(db, storageMock.Object).Handle(
            new GetQuestionByIdQuery(qId, lecturer.Id, UserRole.Lecturer),
            CancellationToken.None);

        detailRes.IsSuccess.Should().BeTrue(detailRes.Error);
        detailRes.Value.QuestionTypeId.Should().Be(listeningType.Id);
        detailRes.Value.QuestionTypeCode.Should().Be("LISTENING_SPEAKING");
        detailRes.Value.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        detailRes.Value.AudioObjectKey.Should().Be(audioKey);
        detailRes.Value.AudioPreviewUrl.Should().Be($"https://r2.private/presigned/{qId}");
        detailRes.Value.AuthoringConfigJson.Should().Be("{\"maxAudioPlays\":2,\"allowNotepad\":true}");
        detailRes.Value.Items.Should().HaveCount(5);

        // GetQuestionAudioPreviewUrl supports practice_questions & enforces RBAC
        var previewRes = await new GetQuestionAudioPreviewUrlQueryHandler(db, storageMock.Object).Handle(
            new GetQuestionAudioPreviewUrlQuery(qId, null, head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        previewRes.IsSuccess.Should().BeTrue(previewRes.Error);
        previewRes.Value.AudioObjectKey.Should().Be(audioKey);
        previewRes.Value.DownloadUrl.Should().Be($"https://r2.private/presigned/{qId}");

        var deniedPreview = await new GetQuestionAudioPreviewUrlQueryHandler(db, storageMock.Object).Handle(
            new GetQuestionAudioPreviewUrlQuery(qId, null, otherLecturer.Id, UserRole.Lecturer),
            CancellationToken.None);
        deniedPreview.IsSuccess.Should().BeFalse();
        deniedPreview.Error.Should().StartWith("FORBIDDEN:");

        // MutateQuestion: updating items on draft replaces cleanly, and returns 409 when an existing item is referenced by PracticeAnswer
        var draftForMutateRes = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id,
            lecturer.Id,
            "Cloze Mutate Test",
            "Fill in 5 words",
            ValidClozeSampleAnswer(),
            ["routine"],
            QuestionDifficulty.Easy,
            BloomLevel.Understand,
            QuestionSource.Manual,
            UsageScope.Practice,
            false,
            null,
            ValidRubric(),
            QuestionTypeId: clozeType.Id,
            Items: FiveClozeItems()), CancellationToken.None);
        draftForMutateRes.IsSuccess.Should().BeTrue(draftForMutateRes.Error);

        var draftEntity = await db.PracticeQuestions.Include(q => q.Items).SingleAsync(q => q.Id == draftForMutateRes.Value);
        var updatedItems = new List<ExamQuestionItemInput>
        {
            new(1, "access", "access", "New 1", 1.00m),
            new(2, "prepare", "prepare", "New 2", 1.00m),
            new(3, "positive", "positive", "New 3", 1.00m),
            new(4, "calm", "calm", "New 4", 1.00m),
            new(5, "skill", "skill", "New 5", 1.00m)
        };
        var mutateSuccess = await new MutateQuestionCommandHandler(db).Handle(new MutateQuestionCommand(
            draftEntity.Id,
            lecturer.Id,
            UserRole.Lecturer,
            QuestionMutationKind.Update,
            new UpdateQuestionDraftDto(
                "Cloze Mutated",
                "Updated content",
                "[Key: (1) access, (2) prepare, (3) positive, (4) calm, (5) skill] Updated model answer with enough length.",
                ["access"],
                QuestionDifficulty.Easy,
                BloomLevel.Understand,
                ValidRubric(),
                null,
                QuestionTypeId: clozeType.Id,
                Items: updatedItems)), CancellationToken.None);
        mutateSuccess.IsSuccess.Should().BeTrue(mutateSuccess.Error);
        var reloadedItems = await db.PracticeQuestionItems.Where(i => i.PracticeQuestionId == draftEntity.Id).OrderBy(i => i.OrderIndex).ToListAsync();
        reloadedItems.Select(i => i.ExpectedAnswer).Should().Equal("access", "prepare", "positive", "calm", "skill");

        // Now attach a PracticeAnswer referencing one of the items -> MutateQuestion must reject with 409 CONFLICT
        db.PracticeAnswers.Add(new PracticeAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            QuestionId = draftEntity.Id,
            QuestionItemId = reloadedItems[0].Id,
            StudentId = Guid.NewGuid(),
            AnswerText = "access",
            InputModality = "TEXT"
        });
        await db.SaveChangesAsync();

        var conflictMutate = await new MutateQuestionCommandHandler(db).Handle(new MutateQuestionCommand(
            draftEntity.Id,
            lecturer.Id,
            UserRole.Lecturer,
            QuestionMutationKind.Update,
            new UpdateQuestionDraftDto(
                "Should Conflict",
                "Updated content",
                "[Key: (1) access, (2) prepare, (3) positive, (4) calm, (5) skill] Updated model answer with enough length.",
                ["access"],
                QuestionDifficulty.Easy,
                BloomLevel.Understand,
                ValidRubric(),
                null,
                QuestionTypeId: clozeType.Id,
                Items: updatedItems)), CancellationToken.None);
        conflictMutate.IsSuccess.Should().BeFalse();
        conflictMutate.Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task BatchApproveQuestions_PersistsPracticeTypeAudioConfigAndItems()
    {
        await using var db = CreateDb();
        var (head, _, _, course, _, _, listeningType, _, _, _, _) = await SeedEnglishCourseAsync(db);
        var audioKey = ValidKey(course.Id);

        var res = await new BatchApproveQuestionsCommandHandler(db).Handle(new BatchApproveQuestionsCommand(
            course.Id,
            head.Id,
            [
                new ApprovedQuestionItemDto(
                    "Batch Approved Part 2.2",
                    "Listen and answer 3 questions.",
                    QuestionDifficulty.Medium,
                    BloomLevel.Apply,
                    UsageScope.Practice,
                    QuestionSource.AiGenerated,
                    new string('L', 65),
                    ["Point 1"],
                    false,
                    null,
                    ValidRubric(),
                    QuestionTypeId: listeningType.Id,
                    AudioObjectKey: audioKey,
                    AuthoringConfigJson: "{\"maxAudioPlays\":2}",
                    Items:
                    [
                        new(1, "Q1?", "A1", "N1", 1.00m),
                        new(2, "Q2?", "A2", "N2", 1.00m),
                        new(3, "Q3?", "A3", "N3", 1.00m)
                    ])
            ]), CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        var savedId = res.Value.ApprovedQuestions.Single().QuestionId;

        var saved = await db.PracticeQuestions.Include(q => q.Items).SingleAsync(q => q.Id == savedId);
        saved.QuestionTypeId.Should().Be(listeningType.Id);
        saved.AudioObjectKey.Should().Be(audioKey);
        saved.AuthoringConfigJson.Should().Be("{\"maxAudioPlays\":2}");
        saved.Items.Should().HaveCount(3);
        saved.Items.OrderBy(i => i.OrderIndex).Select(i => i.ExpectedAnswer).Should().Equal("A1", "A2", "A3");
    }
}
