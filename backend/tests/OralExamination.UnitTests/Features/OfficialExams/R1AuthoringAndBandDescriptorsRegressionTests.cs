using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSetById;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSets;
using OralExamination.Application.Features.QuestionBank.Commands.CreateDraftQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.CreateRubric;
using OralExamination.Application.Features.QuestionBank.Commands.MutateQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.UpdateRubric;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestionById;
using OralExamination.Application.Features.QuestionBank.Queries.GetRubrics;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class R1AuthoringAndBandDescriptorsRegressionTests
{
    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new OralExamDbContext(options);
    }

    private static string SampleBandsJson(string bandLabel = "10", string descriptor = "Broad range and accurate usage.") =>
        JsonSerializer.Serialize(new[]
        {
            new RubricBandDescriptorDto(bandLabel, descriptor),
            new RubricBandDescriptorDto("8", "Good range with occasional slips.")
        }, new JsonSerializerOptions(JsonSerializerDefaults.Web));

    [Fact]
    public async Task QuestionAndRubricHandlers_PreserveValidateAndReturnBandDescriptorsAndAcademicProgramCode()
    {
        await using var db = CreateDbContext();

        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "PEN", Name = "Preparation English", IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, AcademicProgramId = program.Id, Code = "PEN401", Name = "Academic Speaking", Credits = 3, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.r1@fpt.edu.vn", FullName = "Lecturer R1", Role = UserRole.Lecturer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "head.r1@fpt.edu.vn", FullName = "Head R1", Role = UserRole.DepartmentHead, IsActive = true };
        course.DepartmentHeadUserId = head.Id;

        var qt = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ORAL_STANDARD",
            Name = "Speaking",
            ArchetypeCode = QuestionArchetype.OralStandard,
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = head.Id
        };

        db.AcademicPrograms.Add(program);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.Users.AddRange(lecturer, head);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        db.CourseQuestionTypes.Add(qt);
        await db.SaveChangesAsync();

        var createRubricHandler = new CreateRubricCommandHandler(db);

        // Invalid BandDescriptorsJson returns VALIDATION failure
        var invalidCreate = await createRubricHandler.Handle(new CreateRubricCommand(
            lecturer.Id,
            course.Id,
            "Invalid Bands Rubric",
            null,
            [
                new RubricCriterionDraftDto("Range", 5.00m, 0.50m, BloomLevel.Understand, "Range desc", 1, "{not-json"),
                new RubricCriterionDraftDto("Accuracy", 5.00m, 0.50m, BloomLevel.Understand, "Acc desc", 2, null)
            ]), CancellationToken.None);
        invalidCreate.IsSuccess.Should().BeFalse();
        invalidCreate.Error.Should().StartWith("VALIDATION:");

        // Valid CreateRubric persists and returns BandDescriptors
        var bandsJson1 = SampleBandsJson("10", "Wide lexical range.");
        var bandsJson2 = SampleBandsJson("10", "Consistently accurate grammar.");
        var createRes = await createRubricHandler.Handle(new CreateRubricCommand(
            lecturer.Id,
            course.Id,
            "Valid Bands Rubric",
            "Speaking rubric",
            [
                new RubricCriterionDraftDto("Range", 5.00m, 0.50m, BloomLevel.Understand, "Range desc", 1, bandsJson1),
                new RubricCriterionDraftDto("Accuracy", 5.00m, 0.50m, BloomLevel.Understand, "Acc desc", 2, bandsJson2)
            ]), CancellationToken.None);
        createRes.IsSuccess.Should().BeTrue(createRes.Error);
        createRes.Value!.Criteria[0].BandDescriptors.Should().NotBeNullOrEmpty();
        createRes.Value.Criteria[0].BandDescriptors![0].Descriptor.Should().Be("Wide lexical range.");

        var rubricId = createRes.Value.Id;

        // UpdateRubric validates and returns updated BandDescriptors
        var updateRubricHandler = new UpdateRubricCommandHandler(db);
        var invalidUpdate = await updateRubricHandler.Handle(new UpdateRubricCommand(
            lecturer.Id,
            rubricId,
            "Valid Bands Rubric",
            null,
            [
                new RubricCriterionDraftDto("Range", 5.00m, 0.50m, BloomLevel.Understand, "Range desc", 1, "[bad"),
                new RubricCriterionDraftDto("Accuracy", 5.00m, 0.50m, BloomLevel.Understand, "Acc desc", 2, null)
            ]), CancellationToken.None);
        invalidUpdate.IsSuccess.Should().BeFalse();
        invalidUpdate.Error.Should().StartWith("VALIDATION:");

        var updatedBandsJson = SampleBandsJson("10", "Updated lexical precision.");
        var updateRes = await updateRubricHandler.Handle(new UpdateRubricCommand(
            lecturer.Id,
            rubricId,
            "Valid Bands Rubric Updated",
            null,
            [
                new RubricCriterionDraftDto("Range", 5.00m, 0.50m, BloomLevel.Understand, "Range desc", 1, updatedBandsJson),
                new RubricCriterionDraftDto("Accuracy", 5.00m, 0.50m, BloomLevel.Understand, "Acc desc", 2, bandsJson2)
            ]), CancellationToken.None);
        updateRes.IsSuccess.Should().BeTrue(updateRes.Error);
        updateRes.Value!.Criteria[0].BandDescriptors![0].Descriptor.Should().Be("Updated lexical precision.");

        // GetRubrics returns BandDescriptors
        var getRubricsRes = await new GetRubricsQueryHandler(db).Handle(
            new GetRubricsQuery(course.Id, rubricId, lecturer.Id, UserRole.Lecturer),
            CancellationToken.None);
        getRubricsRes.IsSuccess.Should().BeTrue(getRubricsRes.Error);
        getRubricsRes.Value!.Single().Criteria[0].BandDescriptors![0].Descriptor.Should().Be("Updated lexical precision.");

        // GetQuestionById returns AcademicProgramCode + BandDescriptors
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubricId,
            Title = "Q1",
            Content = "Describe a landmark.",
            SampleAnswer = new string('s', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            Source = QuestionSource.Manual,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = lecturer.Id,
            IsActive = true
        };
        db.ExamQuestions.Add(question);
        await db.SaveChangesAsync();

        var qRes = await new GetQuestionByIdQueryHandler(db).Handle(
            new GetQuestionByIdQuery(question.Id, lecturer.Id, UserRole.Lecturer),
            CancellationToken.None);
        qRes.IsSuccess.Should().BeTrue(qRes.Error);
        qRes.Value!.AcademicProgramCode.Should().Be("PEN");
        qRes.Value.Rubric.Criteria[0].BandDescriptors![0].Descriptor.Should().Be("Updated lexical precision.");
    }

    [Fact]
    public async Task ExamSetCrudAndQueries_PopulatePaperCriterionBandDescriptorsWithoutLinqTranslationErrors()
    {
        await using var db = CreateDbContext();

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "head.es@fpt.edu.vn", FullName = "Head ES", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.es@fpt.edu.vn", FullName = "Lecturer ES", Role = UserRole.Lecturer, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, DepartmentHeadUserId = head.Id, Code = "ENT403", Name = "English 4", Credits = 3, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_STANDARD", Name = "Speaking", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 15, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 15 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qt.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric };

        var bands1 = SampleBandsJson("10", "Paper Criterion Band 10.");
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Paper Rubric",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Range", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1, BandDescriptorsJson = bands1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Fluency", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2, BandDescriptorsJson = bands1 }
            ]
        };
        var bankQ1 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Bank Q1",
            Content = "Discuss teamwork.",
            SampleAnswer = new string('t', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            Source = QuestionSource.Manual,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = lecturer.Id,
            IsActive = true
        };
        var bankQ2 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Bank Q2",
            Content = "Discuss leadership.",
            SampleAnswer = new string('l', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            Source = QuestionSource.Manual,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = lecturer.Id,
            IsActive = true
        };

        db.Semesters.Add(semester);
        db.Users.AddRange(head, lecturer);
        db.Courses.Add(course);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        db.CourseQuestionTypes.Add(qt);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.AddRange(bankQ1, bankQ2);
        await db.SaveChangesAsync();

        var createHandler = new CreateExamSetCommandHandler(db);
        var createRes = await createHandler.Handle(new CreateExamSetCommand(
            structure.Id,
            course.Id,
            null,
            "SAMPLE-BAND-01",
            [bankQ1.Id],
            head.Id,
            UserRole.DepartmentHead,
            IsSampleSet: true,
            SlotAssignments: [new ExamSetSlotAssignmentInput(slot.Id, bankQ1.Id)]), CancellationToken.None);

        createRes.IsSuccess.Should().BeTrue(createRes.Error);
        createRes.Value!.Questions[0].Criteria[0].BandDescriptors.Should().NotBeNullOrEmpty();
        createRes.Value.Questions[0].Criteria[0].BandDescriptors![0].Descriptor.Should().Be("Paper Criterion Band 10.");

        var examSetId = createRes.Value.Id;

        var updateRes = await new UpdateExamSetCommandHandler(db).Handle(new UpdateExamSetCommand(
            examSetId,
            "SAMPLE-BAND-01-V2",
            [bankQ2.Id],
            head.Id,
            UserRole.DepartmentHead,
            SlotAssignments: [new ExamSetSlotAssignmentInput(slot.Id, bankQ2.Id)]), CancellationToken.None);
        updateRes.IsSuccess.Should().BeTrue(updateRes.Error);
        updateRes.Value!.Questions[0].Criteria[0].BandDescriptors![0].Descriptor.Should().Be("Paper Criterion Band 10.");

        var byIdRes = await new GetExamSetByIdQueryHandler(db).Handle(
            new GetExamSetByIdQuery(examSetId, head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        byIdRes.IsSuccess.Should().BeTrue(byIdRes.Error);
        byIdRes.Value!.Questions[0].Criteria[0].BandDescriptors![0].Descriptor.Should().Be("Paper Criterion Band 10.");

        var listRes = await new GetExamSetsQueryHandler(db).Handle(
            new GetExamSetsQuery(course.Id, ActorUserId: head.Id, ActorRole: UserRole.DepartmentHead),
            CancellationToken.None);
        listRes.IsSuccess.Should().BeTrue(listRes.Error);
        listRes.Value!.Single().Questions[0].Criteria[0].BandDescriptors![0].Descriptor.Should().Be("Paper Criterion Band 10.");
    }

    [Fact]
    public async Task ClozeCreateAndMutate_SynthesizeRubricAndSampleAnswerWhenOmitted_AndPreserveExistingRubricOnUpdate()
    {
        await using var db = CreateDbContext();
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "PEN", Name = "Prep English", IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), SemesterId = semester.Id, AcademicProgramId = program.Id, Code = "PEN401", Name = "English", Credits = 3, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.cloze@fpt.edu.vn", FullName = "Lec Cloze", Role = UserRole.Lecturer, IsActive = true };
        var clozeQt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = lecturer.Id };
        var stdQt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_STANDARD", Name = "Standard", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 2, IsActive = true, CreatedBy = lecturer.Id };

        db.AcademicPrograms.Add(program);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.Users.Add(lecturer);
        db.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = lecturer.Id,
            IsActive = true
        });
        db.CourseQuestionTypes.AddRange(clozeQt, stdQt);
        await db.SaveChangesAsync();

        var validator = new CreateDraftQuestionCommandValidator(db);
        var clozeItems = new List<ExamQuestionItemInput>
        {
            new(1, "customs", "customs", null, 1m, null),
            new(2, "respect", "respect", null, 1m, null)
        };

        var clozeCmd = new CreateDraftQuestionCommand(
            CourseId: course.Id,
            LecturerId: lecturer.Id,
            Title: "Unit 1 Cloze",
            Content: "Learn local [1:cus____] and show [2:re_____].",
            SampleAnswer: string.Empty,
            KeyPoints: [],
            Difficulty: string.Empty,
            BloomLevel: string.Empty,
            Source: QuestionSource.Manual,
            UsageScope: "exam",
            HasFollowUp: false,
            FollowUpPrompt: null,
            Rubric: null!,
            QuestionTypeId: clozeQt.Id,
            Items: clozeItems);

        var clozeVal = await validator.ValidateAsync(clozeCmd);
        clozeVal.IsValid.Should().BeTrue(string.Join("; ", clozeVal.Errors.Select(e => e.ErrorMessage)));

        var createRes = await new CreateDraftQuestionCommandHandler(db).Handle(clozeCmd, CancellationToken.None);
        createRes.IsSuccess.Should().BeTrue(createRes.Error);

        var createdQuestion = await db.ExamQuestions
            .Include(q => q.Rubric).ThenInclude(r => r.Criteria)
            .SingleAsync(q => q.Id == createRes.Value);
        createdQuestion.Rubric.Name.Should().Be("Cloze Pronunciation - Unit 1 Cloze");
        createdQuestion.Rubric.Criteria.Select(c => (c.CriterionName, c.MaxScore, c.Weight))
            .Should().BeEquivalentTo([
                ("Target Word Accuracy", 6.00m, 0.60m),
                ("Pronunciation & Final Endings", 4.00m, 0.40m)
            ]);
        createdQuestion.SampleAnswer!.Length.Should().BeGreaterThanOrEqualTo(50);

        // Non-Cloze must still reject missing Rubric & short SampleAnswer
        var nonClozeCmd = clozeCmd with
        {
            QuestionTypeId = stdQt.Id,
            SampleAnswer = "Too short",
            Items = null
        };
        var nonClozeVal = await validator.ValidateAsync(nonClozeCmd);
        nonClozeVal.IsValid.Should().BeFalse();

        // MutateQuestion on Cloze with Rubric == null && RubricId == null preserves existing RubricId without duplicate rows
        var rubricCountBefore = await db.Rubrics.CountAsync();
        var originalRubricId = createdQuestion.RubricId;
        var mutateRes = await new MutateQuestionCommandHandler(db).Handle(new MutateQuestionCommand(
            createdQuestion.Id,
            lecturer.Id,
            UserRole.Lecturer,
            QuestionMutationKind.Update,
            new UpdateQuestionDraftDto(
                Title: "Unit 1 Cloze Updated",
                Content: "Learn local [1:cus____] and show [2:re_____].",
                SampleAnswer: string.Empty,
                KeyPoints: [],
                Difficulty: string.Empty,
                BloomLevel: string.Empty,
                Rubric: null,
                CloId: null,
                QuestionTypeId: clozeQt.Id,
                Items: clozeItems)), CancellationToken.None);
        mutateRes.IsSuccess.Should().BeTrue(mutateRes.Error);

        var updatedQuestion = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == createdQuestion.Id);
        updatedQuestion.RubricId.Should().Be(originalRubricId);
        (await db.Rubrics.CountAsync()).Should().Be(rubricCountBefore);

        // Clearing Draft.Items = [] on update must not resurrect deleted items into SampleAnswer
        var clearedRes = await new MutateQuestionCommandHandler(db).Handle(new MutateQuestionCommand(
            createdQuestion.Id,
            lecturer.Id,
            UserRole.Lecturer,
            QuestionMutationKind.Update,
            new UpdateQuestionDraftDto(
                Title: "Unit 1 Cloze Cleared",
                Content: "Learn clean sentence without blanks.",
                SampleAnswer: string.Empty,
                KeyPoints: [],
                Difficulty: string.Empty,
                BloomLevel: string.Empty,
                Rubric: null,
                CloId: null,
                QuestionTypeId: clozeQt.Id,
                Items: [])), CancellationToken.None);
        clearedRes.IsSuccess.Should().BeFalse();

        var clearedExplicitRes = await new MutateQuestionCommandHandler(db).Handle(new MutateQuestionCommand(
            createdQuestion.Id,
            lecturer.Id,
            UserRole.Lecturer,
            QuestionMutationKind.Update,
            new UpdateQuestionDraftDto(
                Title: "Unit 1 Cloze Cleared Explicit",
                Content: "Learn clean sentence without blanks.",
                SampleAnswer: new string('x', 60),
                KeyPoints: [],
                Difficulty: string.Empty,
                BloomLevel: string.Empty,
                Rubric: null,
                CloId: null,
                QuestionTypeId: clozeQt.Id,
                Items: [])), CancellationToken.None);
        clearedExplicitRes.IsSuccess.Should().BeTrue(clearedExplicitRes.Error);
        var clearedQuestion = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == createdQuestion.Id);
        clearedQuestion.SampleAnswer.Should().NotContain("customs");
        clearedQuestion.SampleAnswer.Should().NotContain("respect");
    }

    [Fact]
    public void SpeakingRubricExcelParser_ParsesFormulaStringCellsAndNormalizesWeightPrecision()
    {
        using var ms = new MemoryStream();
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            const string sheetXml = """
                <?xml version="1.0" encoding="UTF-8"?>
                <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
                  <sheetData>
                    <row r="1">
                      <c r="A1" t="str"><f>"Band"</f><v>Band</v></c>
                      <c r="B1" t="str"><f>"Fluency"</f><v>Fluency</v></c>
                      <c r="C1" t="str"><f>"Accuracy"</f><v>Accuracy</v></c>
                      <c r="D1" t="str"><f>"Coherence"</f><v>Coherence</v></c>
                    </row>
                    <row r="2">
                      <c r="A2" t="str"><f>"10"</f><v>10</v></c>
                      <c r="B2" t="str"><f>"Natural flow"</f><v>Natural flow</v></c>
                      <c r="C2" t="str"><f>"Accurate grammar"</f><v>Accurate grammar</v></c>
                      <c r="D2" t="str"><f>"Clear structure"</f><v>Clear structure</v></c>
                    </row>
                  </sheetData>
                </worksheet>
                """;
            var entry = archive.CreateEntry("xl/worksheets/sheet1.xml");
            using var writer = new StreamWriter(entry.Open(), Encoding.UTF8);
            writer.Write(sheetXml);
        }

        var parsed = SpeakingRubricExcelParser.Parse(ms.ToArray(), "FormulaRubric.xlsx");

        parsed.IsSuccess.Should().BeTrue(parsed.Error);
        parsed.Value!.Criteria.Should().HaveCount(3);
        parsed.Value.Criteria.Sum(c => c.MaxScore).Should().Be(10.00m);
        parsed.Value.Criteria.Sum(c => c.Weight).Should().Be(1.00m);
        parsed.Value.Criteria.Should().AllSatisfy(c =>
        {
            c.BandDescriptors.Should().ContainSingle(b => b.Band == "10");
            decimal.Round(c.Weight, 2).Should().Be(c.Weight);
        });
    }

    [Fact]
    public void SlotPresentationRules_MatchesClozeCaseInsensitively_AndHandlesMalformedGroupsJsonSafely()
    {
        var slot = new ExamStructureSlot
        {
            GlobalOrderIndex = 1,
            ItemGroupsJson = SlotPresentationRules.Serialize(new[]
            {
                new ItemGroupRule("CLOZE", "Cloze", 1, 1m, PassageCount: 1)
            })
        };
        var item = new ExamQuestionItem
        {
            OrderIndex = 1,
            PromptText = "Customs",
            ExpectedAnswer = "CUSTOMS",
            InternalWeight = 1m
        };

        var checkErr = SlotPresentationRules.CheckQuestion(slot, null, [item], "Learn local [1:cus____].");
        checkErr.Should().BeNull();

        var malformed = SlotPresentationRules.ReadGroups("{not-valid-json");
        malformed.Should().NotBeNull();
        malformed!.Should().BeEmpty();

        var nullElements = SlotPresentationRules.ReadGroups("[null]");
        nullElements.Should().NotBeNull();
        nullElements!.Should().BeEmpty();
    }
}
