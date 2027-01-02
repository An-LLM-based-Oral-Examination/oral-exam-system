using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamStructure;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamStructure;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamStructures;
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
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class M2QuestionBankAndMockStructurePostgresTests(PostgresFixture fixture)
{
    private static RubricDraftDto ValidRubric() =>
        new("PG16 Rubric 10.0", "Standard English Rubric", 10.00m,
        [
            new("Content", 6.00m, 0.60m, BloomLevel.Understand, "Relevant and accurate", 1),
            new("Language", 4.00m, 0.40m, BloomLevel.Apply, "Clear vocabulary", 2)
        ]);

    [Fact]
    public async Task PracticeBankCrud_AudioPreview_BatchApprove_And_2TierMockStructure_WorkOnPostgres16()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        Guid headId;
        Guid lecturerId;
        Guid studentId;
        Guid courseId;
        Guid clozeTypeId;
        Guid readingTypeId;
        Guid listeningTypeId;
        Guid writingTypeId;
        Guid roleplayTypeId;
        string audioKey;

        await using (var seed = database.CreateContext())
        {
            var academic = await TestData.AcademicAsync(seed);
            var head = new User
            {
                Id = Guid.NewGuid(),
                Email = $"head.{Guid.NewGuid():N}@fpt.edu.vn",
                FullName = "Integration Dept Head",
                Role = UserRole.DepartmentHead,
                IsActive = true
            };
            seed.Users.Add(head);
            headId = head.Id;
            lecturerId = academic.Lecturer.Id;
            studentId = academic.Student.Id;

            var entProgram = new AcademicProgram
            {
                Id = Guid.NewGuid(),
                Code = "ENT",
                Name = "English",
                DepartmentHeadUserId = headId,
                IsActive = true
            };
            var entCourse = new Course
            {
                Id = Guid.NewGuid(),
                Code = "ENT499",
                Name = "English M2 PG16 Test",
                SemesterId = academic.Course.SemesterId,
                AcademicProgramId = entProgram.Id,
                DepartmentHeadUserId = headId,
                IsActive = true
            };
            var clozeType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = entCourse.Id, Code = "READ_ALOUD_CLOZE", Name = "Part 1 Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = headId };
            var readingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = entCourse.Id, Code = "READING_MULTI_ORAL", Name = "Part 2.1 Reading", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 2, IsActive = true, CreatedBy = headId };
            var listeningType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = entCourse.Id, Code = "LISTENING_SPEAKING", Name = "Part 2.2 Listening", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 3, IsActive = true, CreatedBy = headId };
            var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = entCourse.Id, Code = "ENGLISH_WRITING", Name = "Part 3 Writing", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 4, IsActive = true, CreatedBy = headId };
            var roleplayType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = entCourse.Id, Code = "AI_ROLEPLAY", Name = "Part 4 Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, DisplayOrder = 5, IsActive = true, CreatedBy = headId };

            seed.AcademicPrograms.Add(entProgram);
            seed.Courses.Add(entCourse);
            seed.CourseQuestionTypes.AddRange(clozeType, readingType, listeningType, writingType, roleplayType);
            seed.CourseLecturers.Add(new CourseLecturer
            {
                Id = Guid.NewGuid(),
                CourseId = entCourse.Id,
                LecturerUserId = lecturerId,
                AssignedByUserId = headId,
                SemesterId = academic.Course.SemesterId,
                IsActive = true
            });
            await seed.SaveChangesAsync();

            courseId = entCourse.Id;
            clozeTypeId = clozeType.Id;
            readingTypeId = readingType.Id;
            listeningTypeId = listeningType.Id;
            writingTypeId = writingType.Id;
            roleplayTypeId = roleplayType.Id;
            audioKey = $"exam-media/questions/{courseId:D}/0123456789abcdef0123456789abcdef.mp3";
        }

        // 1. Part 4 rejection + CreateDraft + Mutate + Submit + Approve on PG16
        Guid listeningQuestionId;
        await using (var ctx = database.CreateContext())
        {
            var createHandler = new CreateDraftQuestionCommandHandler(ctx);
            var part4Res = await createHandler.Handle(new CreateDraftQuestionCommand(
                courseId, lecturerId, "Part 4", "Blocked", new string('A', 60), ["P"],
                QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, UsageScope.Practice,
                false, null, ValidRubric(), QuestionTypeId: roleplayTypeId), CancellationToken.None);
            part4Res.IsSuccess.Should().BeFalse();
            part4Res.Error.Should().Contain("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");

            var createRes = await createHandler.Handle(new CreateDraftQuestionCommand(
                courseId,
                lecturerId,
                "PG16 Listening Draft",
                "Listen and answer.",
                new string('L', 65),
                ["Key 1"],
                QuestionDifficulty.Medium,
                BloomLevel.Apply,
                QuestionSource.Manual,
                UsageScope.Practice,
                false,
                null,
                ValidRubric(),
                QuestionTypeId: listeningTypeId,
                AudioObjectKey: audioKey,
                AuthoringConfigJson: "{\"maxAudioPlays\":2}",
                Items: [new(1, "Q1?", "A1", null, 1.00m)]), CancellationToken.None);
            createRes.IsSuccess.Should().BeTrue(createRes.Error);
            listeningQuestionId = createRes.Value;
        }

        await using (var mutateCtx = database.CreateContext())
        {
            var mutateRes = await new MutateQuestionCommandHandler(mutateCtx).Handle(new MutateQuestionCommand(
                listeningQuestionId,
                lecturerId,
                UserRole.Lecturer,
                QuestionMutationKind.Update,
                new UpdateQuestionDraftDto(
                    "PG16 Listening Updated",
                    "Listen carefully and answer 5 questions.",
                    new string('L', 70),
                    ["Key 1", "Key 2"],
                    QuestionDifficulty.Medium,
                    BloomLevel.Apply,
                    ValidRubric(),
                    null,
                    QuestionTypeId: listeningTypeId,
                    AudioObjectKey: audioKey,
                    AuthoringConfigJson: "{\"maxAudioPlays\":2}",
                    Items:
                    [
                        new(1, "Q1?", "A1", "N1", 1.00m),
                        new(2, "Q2?", "A2", "N2", 1.00m),
                        new(3, "Q3?", "A3", "N3", 1.00m),
                        new(4, "Q4?", "A4", "N4", 1.00m),
                        new(5, "Q5?", "A5", "N5", 1.00m)
                    ])), CancellationToken.None);
            mutateRes.IsSuccess.Should().BeTrue(mutateRes.Error);
        }

        await using (var reviewCtx = database.CreateContext())
        {
            var subRes = await new BatchSubmitQuestionsForReviewCommandHandler(reviewCtx).Handle(
                new BatchSubmitQuestionsForReviewCommand(courseId, lecturerId, [listeningQuestionId], "PG16 submit"),
                CancellationToken.None);
            subRes.IsSuccess.Should().BeTrue(subRes.Error);

            var revRes = await new ReviewQuestionDecisionCommandHandler(reviewCtx).Handle(
                new ReviewQuestionDecisionCommand(listeningQuestionId, headId, ApprovalStatus.Approved, "Approved on PG16", UsageScope.Practice),
                CancellationToken.None);
            revRes.IsSuccess.Should().BeTrue(revRes.Error);
        }

        // 2. GetQuestions + GetQuestionById + GetQuestionAudioPreviewUrl + BatchApprove on PG16
        await using (var queryCtx = database.CreateContext())
        {
            var listRes = await new GetQuestionsQueryHandler(queryCtx).Handle(
                new GetQuestionsQuery(
                    CourseId: courseId,
                    UsageScope: "practice",
                    ActorId: lecturerId,
                    ActorRole: UserRole.Lecturer,
                    QuestionTypeId: listeningTypeId,
                    ArchetypeCode: QuestionArchetype.StimulusMultiOral),
                CancellationToken.None);
            listRes.IsSuccess.Should().BeTrue(listRes.Error);
            var item = listRes.Value.Items.Should().ContainSingle().Subject;
            item.Id.Should().Be(listeningQuestionId);
            item.ItemCount.Should().Be(5);
            item.HasAudio.Should().BeTrue();

            var storageStub = new StubStorageService(listeningQuestionId);

            var detailRes = await new GetQuestionByIdQueryHandler(queryCtx, storageStub).Handle(
                new GetQuestionByIdQuery(listeningQuestionId, lecturerId, UserRole.Lecturer),
                CancellationToken.None);
            detailRes.IsSuccess.Should().BeTrue(detailRes.Error);
            detailRes.Value.AudioPreviewUrl.Should().Be($"https://r2.private/{listeningQuestionId}");
            detailRes.Value.Items.Should().HaveCount(5);

            var previewRes = await new GetQuestionAudioPreviewUrlQueryHandler(queryCtx, storageStub).Handle(
                new GetQuestionAudioPreviewUrlQuery(listeningQuestionId, null, headId, UserRole.DepartmentHead),
                CancellationToken.None);
            previewRes.IsSuccess.Should().BeTrue(previewRes.Error);
            previewRes.Value.DownloadUrl.Should().Be($"https://r2.private/{listeningQuestionId}");

            var batchRes = await new BatchApproveQuestionsCommandHandler(queryCtx).Handle(new BatchApproveQuestionsCommand(
                courseId,
                headId,
                [
                    new ApprovedQuestionItemDto(
                        "PG16 Batch Cloze",
                        "Fill in (1) r_____, (2) f_____, (3) s_____, (4) s_____, (5) p_____.",
                        QuestionDifficulty.Easy,
                        BloomLevel.Understand,
                        UsageScope.Practice,
                        QuestionSource.AiGenerated,
                        "[Key: (1) routine, (2) focus, (3) share, (4) stress, (5) progress] Steady routine helps.",
                        ["routine"],
                        false,
                        null,
                        ValidRubric(),
                        QuestionTypeId: clozeTypeId,
                        Items:
                        [
                            new(1, "routine", "routine", null, 1.00m),
                            new(2, "focus", "focus", null, 1.00m),
                            new(3, "share", "share", null, 1.00m),
                            new(4, "stress", "stress", null, 1.00m),
                            new(5, "progress", "progress", null, 1.00m)
                        ]),
                    new ApprovedQuestionItemDto(
                        "PG16 Reading", "Read the passage about study habits and answer the questions.",
                        QuestionDifficulty.Medium, BloomLevel.Apply, UsageScope.Practice, QuestionSource.Manual,
                        "Students plan their study time, work in pairs and review their progress weekly.",
                        ["study"], false, null, ValidRubric(), QuestionTypeId: readingTypeId,
                        Items:
                        [
                            new(1, "What do students plan?", "Study time", null, 1.00m),
                            new(2, "How do they work?", "In pairs", null, 1.00m),
                            new(3, "How often do they review?", "Weekly", null, 1.00m)
                        ]),
                    new ApprovedQuestionItemDto(
                        "PG16 Writing", "Write a paragraph describing your weekly study plan.",
                        QuestionDifficulty.Hard, BloomLevel.Apply, UsageScope.Practice, QuestionSource.Manual,
                        "I review my notes every Monday and practise speaking with a partner on Fridays.",
                        ["study"], false, null, ValidRubric(), QuestionTypeId: writingTypeId)
                ]), CancellationToken.None);
            batchRes.IsSuccess.Should().BeTrue(batchRes.Error);
        }

        // 3. 2-Tier MOCK ExamStructure Create -> Update (with MockExamSession version bump) -> Get on PG16
        Guid structureId;
        Guid firstSectionId;
        List<SaveMockStructureSectionInput> sections =
        [
            new(1, "Part 1: Cloze", null, 6,
            [
                new(1, clozeTypeId, Difficulty: QuestionDifficulty.Easy, MaxPoints: 2.00m, MinSubItems: 5, MaxSubItems: 5)
            ]),
            new(2, "Part 2: Reading & Listening", null, 7,
            [
                new(1, readingTypeId, Difficulty: QuestionDifficulty.Medium, MaxPoints: 2.00m, MinSubItems: 3, MaxSubItems: 3),
                new(2, listeningTypeId, Difficulty: QuestionDifficulty.Medium, MaxPoints: 2.50m, MinSubItems: 5, MaxSubItems: 5, MaxAudioPlays: 2, AllowNotepad: true)
            ]),
            new(3, "Part 3: Writing", null, 7,
            [
                new(1, writingTypeId, Difficulty: QuestionDifficulty.Hard, MaxPoints: 3.50m)
            ])
        ];

        await using (var structCtx = database.CreateContext())
        {
            var createStruct = await new CreateExamStructureCommandHandler(structCtx).Handle(new CreateExamStructureCommand(
                headId, courseId, "PG16 2-Tier Mock", 1, 1, "{}", Sections: sections), CancellationToken.None);
            createStruct.IsSuccess.Should().BeTrue(createStruct.Error);
            structureId = createStruct.Value.Id;
            firstSectionId = createStruct.Value.Sections[0].Id;

            structCtx.MockExamSessions.Add(new MockExamSession
            {
                Id = Guid.NewGuid(),
                CourseId = courseId,
                StudentId = studentId,
                ExpiresAt = DateTime.UtcNow.AddMinutes(20),
                ResultSectionsJson = $"[{{\"sectionId\":\"{firstSectionId:D}\",\"orderIndex\":1,\"title\":\"Part 1: Cloze\"}}]"
            });
            await structCtx.SaveChangesAsync();
        }

        await using (var updateCtx = database.CreateContext())
        {
            var updateStruct = await new UpdateExamStructureCommandHandler(updateCtx).Handle(new UpdateExamStructureCommand(
                headId, structureId, "PG16 2-Tier Mock v2", 1, 1, "{}", Sections: sections), CancellationToken.None);
            updateStruct.IsSuccess.Should().BeTrue(updateStruct.Error);
            updateStruct.Value.Version.Should().Be(2);
            updateStruct.Value.Id.Should().NotBe(structureId);

            var listStructs = await new GetExamStructuresQueryHandler(updateCtx).Handle(
                new GetExamStructuresQuery(courseId, null, true, headId, UserRole.DepartmentHead, MockOnly: true),
                CancellationToken.None);
            listStructs.IsSuccess.Should().BeTrue(listStructs.Error);
            var activeMock = listStructs.Value.Should().ContainSingle().Subject;
            activeMock.Id.Should().Be(updateStruct.Value.Id);
            activeMock.Sections.Should().HaveCount(3);
            activeMock.TotalQuestions.Should().Be(4);
            activeMock.DurationMinutes.Should().Be(20);
        }
    }

    private sealed class StubStorageService(Guid questionId) : IStorageService
    {
        public Task<string> UploadFileAsync(Stream fileStream, string objectKey, string contentType) =>
            Task.FromResult(objectKey);

        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(string objectKey, string contentType, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StoragePresignedUploadResult($"https://r2.private/upload/{objectKey}", objectKey, DateTime.UtcNow.Add(expiresIn), new Dictionary<string, string>()));

        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(string objectKey, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StoragePresignedDownloadResult($"https://r2.private/{questionId}", objectKey, DateTime.UtcNow.Add(expiresIn)));

        public Task<StorageObjectMetadata?> GetObjectMetadataAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult<StorageObjectMetadata?>(null);

        public Task<bool> ObjectExistsAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult(true);

        public Task<bool> VerifySha256Async(string objectKey, string expectedSha256Hex, CancellationToken cancellationToken = default) =>
            Task.FromResult(true);
    }
}
