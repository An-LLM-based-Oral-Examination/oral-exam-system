using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OralExamination.Application.Features.Courses.Commands.CreateCourseClo;
using OralExamination.Application.Features.Courses.Commands.DeleteCourseClo;
using OralExamination.Application.Features.Courses.Commands.UpdateCourseClo;
using OralExamination.Application.Features.Courses.Queries.GetCourseClos;
using OralExamination.Application.Features.Courses.Queries.GetManagedCloCourses;
using OralExamination.Application.Features.QuestionBank.Commands.CreateDraftQuestion;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.Courses;

public class CourseCloOwnershipTests
{
    private static OralExamDbContext NewContext() => new(new DbContextOptionsBuilder<OralExamDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    private static Course NewCourse(Guid? owner = null, Guid? programOwner = null)
    {
        var course = new Course { Code = "PRN", Name = "Course", DepartmentHeadUserId = owner };
        if (programOwner.HasValue)
        {
            course.AcademicProgram = new AcademicProgram { Code = "SE", Name = "Software", DepartmentHeadUserId = programOwner };
            course.AcademicProgramId = course.AcademicProgram.Id;
        }
        return course;
    }

    private static CourseClo NewClo(Course course, string code = "CLO1") => new()
    { CourseId = course.Id, CloCode = code, Description = "Outcome", BloomLevel = BloomLevel.Apply };

    private static string Head(Guid id) => $"{UserRole.DepartmentHead}:{id}";

    [Fact]
    public async Task List_AssignedLecturerCanOnlyReadActiveClos()
    {
        await using var db = NewContext();
        var lecturerId = Guid.NewGuid();
        var course = NewCourse();
        course.IsActive = true;
        var inactiveClo = NewClo(course, "CLO2");
        inactiveClo.IsActive = false;
        db.Courses.Add(course);
        db.CourseClos.AddRange(NewClo(course), inactiveClo);
        db.CourseLecturers.Add(new CourseLecturer { CourseId = course.Id, LecturerUserId = lecturerId });
        await db.SaveChangesAsync();

        var handler = new GetCourseClosQueryHandler(db);
        var actor = $"{UserRole.Lecturer}:{lecturerId}";
        var active = await handler.Handle(new(course.Id, true, actor), default);
        active.IsSuccess.Should().BeTrue();
        active.Value.Select(clo => clo.CloCode).Should().Equal("CLO1");
        (await handler.Handle(new(course.Id, false, actor), default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(new(course.Id, true, $"{UserRole.Lecturer}:{Guid.NewGuid()}"), default))
            .IsSuccess.Should().BeFalse();
    }

    [Theory]
    [InlineData(null)]
    [InlineData("department_head")]
    [InlineData("department_head:invalid")]
    [InlineData("student")]
    [InlineData("examination_officer")]
    public async Task Create_MissingIdentityOrNonManager_IsForbidden(string? actor)
    {
        await using var db = NewContext();
        var course = NewCourse(Guid.NewGuid());
        db.Courses.Add(course);
        await db.SaveChangesAsync();
        var result = await new CreateCourseCloCommandHandler(db).Handle(
            new(course.Id, "CLO1", "Outcome", BloomLevel.Apply, 1, actor), default);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("FORBIDDEN:");
        (await db.CourseClos.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Create_ProgramOwnerWinsOverLegacyCourseOwner()
    {
        await using var db = NewContext();
        var owner = Guid.NewGuid();
        var oldOwner = Guid.NewGuid();
        var course = NewCourse(oldOwner, owner);
        db.Courses.Add(course);
        await db.SaveChangesAsync();
        var handler = new CreateCourseCloCommandHandler(db);
        var denied = await handler.Handle(new(course.Id, "CLO1", "Outcome", BloomLevel.Apply, 1, Head(oldOwner)), default);
        denied.IsSuccess.Should().BeFalse();
        var allowed = await handler.Handle(new(course.Id, " clo1 ", " Outcome ", BloomLevel.Apply, 1, Head(owner)), default);
        allowed.IsSuccess.Should().BeTrue();
        allowed.Value.CloCode.Should().Be("CLO1");
        allowed.Value.Description.Should().Be("Outcome");
    }

    [Fact]
    public async Task Create_NoOwner_FailsClosed()
    {
        await using var db = NewContext();
        var course = NewCourse();
        db.Courses.Add(course);
        await db.SaveChangesAsync();
        var result = await new CreateCourseCloCommandHandler(db).Handle(
            new(course.Id, "CLO1", "Outcome", BloomLevel.Apply, 1, Head(Guid.NewGuid())), default);
        result.Error.Should().StartWith("FORBIDDEN:");
    }

    [Fact]
    public async Task Create_CaseAndWhitespaceDuplicateInLegacyData_IsConflict()
    {
        await using var db = NewContext();
        var course = NewCourse();
        db.Courses.Add(course);
        db.CourseClos.Add(NewClo(course, " clo1 "));
        await db.SaveChangesAsync();
        var result = await new CreateCourseCloCommandHandler(db).Handle(
            new(course.Id, "CLO1", "Outcome", BloomLevel.Apply, 1, UserRole.Admin), default);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task Update_AndDelete_UnassignedCourse_RejectWithoutMutation()
    {
        await using var db = NewContext();
        var course = NewCourse();
        var clo = NewClo(course);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        await db.SaveChangesAsync();
        var actor = Head(Guid.NewGuid());
        var update = await new UpdateCourseCloCommandHandler(db).Handle(
            new(course.Id, clo.Id, "NEW", "Changed", BloomLevel.Create, 2, true, actor), default);
        var delete = await new DeleteCourseCloCommandHandler(db).Handle(new(course.Id, clo.Id, actor), default);
        update.Error.Should().StartWith("FORBIDDEN:");
        delete.Error.Should().StartWith("FORBIDDEN:");
        clo.CloCode.Should().Be("CLO1");
        (await db.CourseClos.CountAsync()).Should().Be(1);
    }

    [Theory]
    [InlineData("practice")]
    [InlineData("exam")]
    [InlineData("slotId")]
    [InlineData("inClassShift")]
    public async Task Delete_ReferencedClo_IsConflictAndPreservesReferences(string reference)
    {
        await using var db = NewContext();
        var course = NewCourse();
        var clo = NewClo(course);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        if (reference == "practice") db.PracticeQuestions.Add(new PracticeQuestion
        { CourseId = course.Id, CloId = clo.Id, Title = "Question", Content = "Content", Difficulty = "easy" });
        if (reference == "exam") db.ExamQuestions.Add(new ExamQuestion
        { CourseId = course.Id, CloId = clo.Id, Title = "Question", Content = "Content", Difficulty = "easy" });
        if (reference == "slotId")
        {
            var structure = new ExamStructure { CourseId = course.Id, Name = "Structure" };
            var section = new ExamStructureSection { StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 10 };
            var slot = new ExamStructureSlot
            {
                StructureId = structure.Id,
                SectionId = section.Id,
                SlotOrderInSection = 1,
                GlobalOrderIndex = 1,
                QuestionTypeId = Guid.NewGuid(),
                CloId = clo.Id,
                Difficulty = QuestionDifficulty.Easy,
                BloomLevel = BloomLevel.Apply,
                MaxPoints = 10m
            };
            db.ExamStructures.Add(structure);
            db.ExamStructureSections.Add(section);
            db.ExamStructureSlots.Add(slot);
        }
        if (reference == "inClassShift")
        {
            var cls = new Class
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                Code = "SE1801",
                Name = "SE1801",
                IsActive = true
            };
            db.Classes.Add(cls);
            db.InClassExamShifts.Add(new InClassExamShift
            {
                ClassId = cls.Id,
                LecturerId = Guid.NewGuid(),
                ShiftName = "Shift",
                TotpSecretKey = "JBSWY3DPEHPK3PXP",
                QuestionPoolMode = "SELECTED_CLOS",
                SelectedCloIdsJson = $"[\"{clo.Id}\"]"
            });
        }
        await db.SaveChangesAsync();
        var result = await new DeleteCourseCloCommandHandler(db).Handle(new(course.Id, clo.Id, UserRole.Admin), default);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT: CLO_IN_USE:");
        (await db.CourseClos.AnyAsync(c => c.Id == clo.Id)).Should().BeTrue();
    }

    [Fact]
    public async Task Delete_UnrelatedSlotClo_DoesNotBlock()
    {
        await using var db = NewContext();
        var course = NewCourse();
        var clo = NewClo(course);
        var otherClo = NewClo(course, "CLO10");
        var structure = new ExamStructure { CourseId = course.Id, Name = "Structure" };
        var section = new ExamStructureSection { StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 10 };
        var slot = new ExamStructureSlot
        {
            StructureId = structure.Id,
            SectionId = section.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = Guid.NewGuid(),
            CloId = otherClo.Id,
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Apply,
            MaxPoints = 10m
        };
        db.Courses.Add(course);
        db.CourseClos.AddRange(clo, otherClo);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        await db.SaveChangesAsync();
        var result = await new DeleteCourseCloCommandHandler(db).Handle(new(course.Id, clo.Id, UserRole.Admin), default);
        result.IsSuccess.Should().BeTrue();
    }

    [Theory]
    [InlineData("practice", true)]
    [InlineData("exam", true)]
    [InlineData("practice", false)]
    [InlineData("exam", false)]
    public async Task DraftQuestion_RejectsForeignOrInactiveClo(string scope, bool foreignCourse)
    {
        await using var db = NewContext();
        var course = NewCourse();
        var other = NewCourse();
        other.Code = "OTHER";
        var clo = NewClo(foreignCourse ? other : course);
        clo.IsActive = foreignCourse;
        var head = new User { Email = "head@example.test", FullName = "Department Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Email = "lecturer@example.test", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        course.DepartmentHeadUserId = head.Id;
        db.Courses.AddRange(course, other);
        db.CourseClos.Add(clo);
        db.Users.AddRange(head, lecturer);
        db.CourseLecturers.Add(new CourseLecturer { CourseId = course.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        await db.SaveChangesAsync();
        var authorId = scope == "exam" ? lecturer.Id : head.Id;
        var command = new CreateDraftQuestionCommand(course.Id, authorId, "Question", "Question content",
            null, [], "easy", BloomLevel.Apply, "manual", scope, false, null,
            new RubricDraftDto("Rubric", null, 10m,
                [new("First", 5m, 0.5m, BloomLevel.Apply, "Criterion"), new("Second", 5m, 0.5m, BloomLevel.Apply, "Criterion")]),
            CloId: clo.Id);
        var result = await new CreateDraftQuestionCommandHandler(db).Handle(command, default);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("CLO");
        (await db.PracticeQuestions.CountAsync()).Should().Be(0);
        (await db.ExamQuestions.CountAsync()).Should().Be(0);
        (await db.Rubrics.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task ListAndCoursePicker_UseCanonicalOwnership_AndDoNotExposeForeignClos()
    {
        await using var db = NewContext();
        var owner = Guid.NewGuid();
        var legacyOwner = Guid.NewGuid();
        var owned = NewCourse(legacyOwner, owner);
        var legacy = NewCourse(owner); legacy.Code = "LEGACY";
        var foreign = NewCourse(owner, Guid.NewGuid()); foreign.Code = "FOREIGN";
        var unassigned = NewCourse(); unassigned.Code = "UNASSIGNED";
        db.Courses.AddRange(owned, legacy, foreign, unassigned);
        db.CourseClos.AddRange(NewClo(owned), NewClo(foreign));
        await db.SaveChangesAsync();
        var picker = await new GetManagedCloCoursesQueryHandler(db).Handle(new(Head(owner)), default);
        picker.IsSuccess.Should().BeTrue();
        picker.Value.Select(c => c.Id).Should().BeEquivalentTo([owned.Id, legacy.Id]);
        var handler = new GetCourseClosQueryHandler(db);
        var allowed = await handler.Handle(new(owned.Id, false, Head(owner)), default);
        allowed.Value.Should().ContainSingle();
        var denied = await handler.Handle(new(foreign.Id, false, Head(owner)), default);
        denied.Error.Should().StartWith("FORBIDDEN:");
        (await handler.Handle(new(owned.Id), default)).Error.Should().StartWith("FORBIDDEN:");
    }

    [Fact]
    public async Task CoursePicker_RequiresProgramOwnership_IncludingWhenProgramHasNoHead()
    {
        await using var db = NewContext();
        var head = Guid.NewGuid();
        var owned = NewCourse(null, head);
        var directOnly = NewCourse(head);
        var noProgramHead = NewCourse(head, Guid.Empty);
        var foreign = NewCourse(head, Guid.NewGuid());
        db.Courses.AddRange(owned, directOnly, noProgramHead, foreign);
        await db.SaveChangesAsync();
        var handler = new GetManagedCloCoursesQueryHandler(db);
        var result = await handler.Handle(new(Head(head)), default);
        result.Value.Select(x => x.Id).Should().BeEquivalentTo([owned.Id, directOnly.Id, noProgramHead.Id]);
        var otherHead = await handler.Handle(new(Head(Guid.NewGuid())), default);
        otherHead.Value.Should().BeEmpty();
        var admin = await handler.Handle(new(UserRole.Admin), default);
        admin.Value.Should().HaveCount(4);
    }

    [Fact]
    public async Task Update_LegacyCaseDuplicate_IsConflictAndDoesNotChangeCode()
    {
        await using var db = NewContext();
        var course = NewCourse();
        var clo = NewClo(course);
        db.Courses.Add(course);
        db.CourseClos.AddRange(clo, NewClo(course, " clo2 "));
        await db.SaveChangesAsync();
        var result = await new UpdateCourseCloCommandHandler(db).Handle(
            new(course.Id, clo.Id, "CLO2", "Changed", BloomLevel.Apply, 2, true, UserRole.Admin), default);
        result.Error.Should().StartWith("CONFLICT:");
        clo.CloCode.Should().Be("CLO1");
    }

    [Theory]
    [InlineData(typeof(PracticeQuestion))]
    [InlineData(typeof(ExamQuestion))]
    public void Model_QuestionCloReference_RestrictsConcurrentDelete(Type questionType)
    {
        using var db = NewContext();
        var foreignKey = db.Model.FindEntityType(questionType)!.GetForeignKeys()
            .Single(key => key.PrincipalEntityType.ClrType == typeof(CourseClo));
        foreignKey.DeleteBehavior.Should().Be(DeleteBehavior.Restrict);
    }

    [Fact]
    public void SchemaRepair_CloReferencesNeverUseSetNull()
    {
        using var db = NewContext();
        var cloForeignKeys = db.Model.GetEntityTypes()
            .SelectMany(entity => entity.GetForeignKeys())
            .Where(fk => fk.PrincipalEntityType.ClrType == typeof(CourseClo))
            .ToList();

        cloForeignKeys.Should().HaveCountGreaterOrEqualTo(3);
        cloForeignKeys.Should().OnlyContain(fk => fk.DeleteBehavior == DeleteBehavior.Restrict,
            "mọi khóa ngoại trỏ tới course_clos trong EF Model phải dùng Restrict và không bao giờ dùng SetNull");

        var migrationsDir = System.IO.Path.Combine(AppContext.BaseDirectory, "../../../../../src/Infrastructure/Migrations");
        var baselineFiles = System.IO.Directory.GetFiles(migrationsDir, "*_InitialCleanBaseline.cs");
        baselineFiles.Should().ContainSingle();
        var baselineCode = System.IO.File.ReadAllText(baselineFiles[0]);

        var cloFkBlocks = System.Text.RegularExpressions.Regex.Matches(
            baselineCode,
            @"table\.ForeignKey\([^;]*?principalTable:\s*""course_clos""[^;]*?\);",
            System.Text.RegularExpressions.RegexOptions.Singleline);
        cloFkBlocks.Count.Should().BeGreaterOrEqualTo(3);
        foreach (System.Text.RegularExpressions.Match match in cloFkBlocks)
        {
            match.Value.Should().Contain("ReferentialAction.Restrict");
            match.Value.Should().NotContain("ReferentialAction.SetNull");
        }
    }

    [Fact]
    public async Task Update_CodeReferencedBySlot_RequiresReferenceToBeRemovedFirst()
    {
        await using var db = NewContext();
        var course = NewCourse();
        var clo = NewClo(course);
        var structure = new ExamStructure { CourseId = course.Id, Name = "Structure" };
        var section = new ExamStructureSection { StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 10 };
        var slot = new ExamStructureSlot
        {
            StructureId = structure.Id,
            SectionId = section.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = Guid.NewGuid(),
            CloId = clo.Id,
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Apply,
            MaxPoints = 10m
        };
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        await db.SaveChangesAsync();

        // v3 3NF: ExamStructureSlot tham chiếu CLO qua khóa ngoại CloId (không còn JSON clo_code),
        // nên đổi mã CloCode là an toàn trong khi xóa CLO đang được slot tham chiếu vẫn bị chặn CONFLICT: CLO_IN_USE:.
        var result = await new UpdateCourseCloCommandHandler(db).Handle(
            new(course.Id, clo.Id, "RENAMED", "Outcome", BloomLevel.Apply, 1, true, UserRole.Admin), default);
        result.IsSuccess.Should().BeTrue();
        clo.CloCode.Should().Be("RENAMED");
        (await db.ExamStructureSlots.SingleAsync(s => s.Id == slot.Id)).CloId.Should().Be(clo.Id);

        var deleteResult = await new DeleteCourseCloCommandHandler(db).Handle(
            new(course.Id, clo.Id, UserRole.Admin), default);
        deleteResult.IsSuccess.Should().BeFalse();
        deleteResult.Error.Should().StartWith("CONFLICT: CLO_IN_USE:");
    }

    [Fact]
    public void CloRestrictionMigration_IsDiscoveredAndGeneratesReversibleSqlWithoutDatabaseConnection()
    {
        using var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseNpgsql("Host=127.0.0.1;Database=offline_script_only;Username=offline").Options);
        const string baseline = "20261201144056_InitialCleanBaseline";
        db.Database.GetMigrations().Should().Contain(baseline);

        var migrator = db.GetService<IMigrator>();
        var up = migrator.GenerateScript(Migration.InitialDatabase, baseline);
        up.Should().Contain("FK_practice_questions_course_clos_clo_id");
        up.Should().Contain("fk_exam_questions_clo_course");
        up.Should().Contain("FK_exam_structure_slots_course_clos_clo_id");
        up.Should().Contain("ON DELETE RESTRICT");
        up.Should().NotMatchRegex(@"(?i)REFERENCES\s+""?course_clos""?\s*\([^)]+\)\s+ON\s+DELETE\s+SET\s+NULL");

        var down = migrator.GenerateScript(baseline, Migration.InitialDatabase);
        down.Should().MatchRegex(@"(?i)DROP\s+TABLE\s+""?course_clos""?");
        down.Should().MatchRegex(@"(?i)DROP\s+TABLE\s+""?exam_questions""?");
        down.Should().MatchRegex(@"(?i)DROP\s+TABLE\s+""?practice_questions""?");
    }
}
