using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.OfficialExams.Queries;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamStructures;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class Wave1WorkflowFixesTests
{
    private static OralExamDbContext CreateContext() => new(
        new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options);

    [Fact]
    public async Task ActivateOfficialBlueprintVersion_SwitchesActiveVersion_AndWritesAuditLog()
    {
        await using var db = CreateContext();
        var head = new User { Email = "head@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var otherHead = new User { Email = "other@test.local", FullName = "Other", Role = UserRole.DepartmentHead, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "SWP391", Name = "Capstone", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var v1 = new ExamStructure { CourseId = course.Id, Name = "Blueprint v1", Version = 1, StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = false };
        var v2 = new ExamStructure { CourseId = course.Id, Name = "Blueprint v2", Version = 2, StructureKind = ExamStructureKind.Official, TotalQuestions = 3, DurationMinutes = 45, IsActive = true, ParentStructureId = v1.Id };
        db.Users.AddRange(head, otherHead);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.ExamStructures.AddRange(v1, v2);
        await db.SaveChangesAsync();

        var handler = new ActivateOfficialBlueprintVersionCommandHandler(db);

        var forbidden = await handler.Handle(new ActivateOfficialBlueprintVersionCommand(course.Id, v1.Id, otherHead.Id, UserRole.DepartmentHead), default);
        forbidden.IsSuccess.Should().BeFalse();

        var activated = await handler.Handle(new ActivateOfficialBlueprintVersionCommand(course.Id, v1.Id, head.Id, UserRole.DepartmentHead), default);
        activated.IsSuccess.Should().BeTrue(activated.Error);
        activated.Value!.Id.Should().Be(v1.Id);
        activated.Value.IsActive.Should().BeTrue();

        var reloadedV1 = await db.ExamStructures.AsNoTracking().SingleAsync(x => x.Id == v1.Id);
        var reloadedV2 = await db.ExamStructures.AsNoTracking().SingleAsync(x => x.Id == v2.Id);
        reloadedV1.IsActive.Should().BeTrue();
        reloadedV2.IsActive.Should().BeFalse();

        var log = await db.AuditLogs.AsNoTracking().SingleAsync(x => x.Action == "ACTIVATE_OFFICIAL_BLUEPRINT_VERSION");
        log.EntityId.Should().Be(v1.Id);
        log.UserId.Should().Be(head.Id);

        // Editing while v1 is active (and v2 exists) must chain v3 off v2 without unique index collision
        var qt = new CourseQuestionType { CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true };
        db.CourseQuestionTypes.Add(qt);
        db.ExamSets.Add(new ExamSet { CourseId = course.Id, StructureId = v1.Id, SetCode = "REF-V1", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = head.Id });
        await db.SaveChangesAsync();

        var saveHandler = new SaveOfficialBlueprintCommandHandler(db);
        var upgraded = await saveHandler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "Blueprint v3",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Phần 1",
                        DurationMinutes = 20,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = qt.Id,
                                Difficulty = "medium",
                                MaxPoints = 10m,
                                InputMode = ExamInputMode.VoiceOnly,
                                HasFollowUp = false,
                                MaxFollowUpQuestions = 0
                            }
                        ]
                    }
                ]
            },
            head.Id,
            UserRole.DepartmentHead), default);
        upgraded.IsSuccess.Should().BeTrue(upgraded.Error);
        upgraded.Value!.CreatedNewVersion.Should().BeTrue();
        upgraded.Value.Blueprint.Version.Should().Be(3);
        upgraded.Value.Blueprint.ParentStructureId.Should().Be(v2.Id);
        (await db.ExamStructures.AsNoTracking().SingleAsync(x => x.Id == v1.Id)).IsActive.Should().BeFalse();
        (await db.ExamStructures.AsNoTracking().SingleAsync(x => x.Id == upgraded.Value.Blueprint.Id)).IsActive.Should().BeTrue();
    }

    [Fact]
    public async Task SwitchPreparationBlueprintVersion_MigratesUnusedAssignments_AndBlocksWhenHandedOverOrPublished()
    {
        await using var db = CreateContext();
        var head = new User { Email = "head@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Email = "lec@test.local", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var officer = new User { Email = "eo@test.local", FullName = "Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "PRN231", Name = "Back-End", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var qt = new CourseQuestionType { CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true };
        var v1 = new ExamStructure { CourseId = course.Id, Name = "Blueprint v1", Version = 1, StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 20, IsActive = false };
        var sec1 = new ExamStructureSection { StructureId = v1.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 20 };
        var slot1 = new ExamStructureSlot { StructureId = v1.Id, SectionId = sec1.Id, GlobalOrderIndex = 1, SlotOrderInSection = 1, QuestionTypeId = qt.Id, Difficulty = "medium", MaxPoints = 10m };
        var v2 = new ExamStructure { CourseId = course.Id, Name = "Blueprint v2", Version = 2, StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 25, IsActive = true, ParentStructureId = v1.Id };
        var sec2 = new ExamStructureSection { StructureId = v2.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 25 };
        var slot2 = new ExamStructureSlot { StructureId = v2.Id, SectionId = sec2.Id, GlobalOrderIndex = 1, SlotOrderInSection = 1, QuestionTypeId = qt.Id, Difficulty = "medium", MaxPoints = 10m };
        var session = new OfficialExamSession
        {
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = v1.Id,
            Title = "PRN231 FE",
            ExamDate = new DateOnly(2026, 12, 20),
            Status = "scheduled",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            CreatedBy = officer.Id,
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow,
            RequiredSetCount = 2,
            PreparationDeadline = DateTime.UtcNow.AddDays(7)
        };
        var unusedAssignment = new ExamAuthoringAssignment
        {
            CourseId = course.Id,
            SessionId = session.Id,
            StructureId = v1.Id,
            LecturerId = lecturer.Id,
            AssignedBy = head.Id,
            SetCount = 2,
            Deadline = DateTime.UtcNow.AddDays(5)
        };

        db.Users.AddRange(head, lecturer, officer);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qt);
        db.ExamStructures.AddRange(v1, v2);
        db.ExamStructureSections.AddRange(sec1, sec2);
        db.ExamStructureSlots.AddRange(slot1, slot2);
        db.OfficialExamSessions.Add(session);
        db.ExamAuthoringAssignments.Add(unusedAssignment);
        await db.SaveChangesAsync();

        var workflow = new ExamPreparationCommandHandler(db);
        var switched = await workflow.Handle(
            new ExamPreparationCommand(
                session.Id,
                head.Id,
                UserRole.DepartmentHead,
                PreparationAction.SwitchBlueprint,
                TargetStructureId: v2.Id),
            default);

        switched.IsSuccess.Should().BeTrue(switched.Error);
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(x => x.Id == session.Id)).ExamStructureId.Should().Be(v2.Id);
        var migrated = await db.ExamAuthoringAssignments.AsNoTracking().SingleAsync(x => x.SessionId == session.Id && x.LecturerId == lecturer.Id);
        migrated.StructureId.Should().Be(v2.Id);
        migrated.SetCount.Should().Be(2);
        (await db.Notifications.AsNoTracking().AnyAsync(n => n.UserId == lecturer.Id)).Should().BeTrue();
        (await db.AuditLogs.AsNoTracking().AnyAsync(a => a.Action == "SWITCH_PREPARATION_BLUEPRINT_VERSION")).Should().BeTrue();

        // When shift is published, switching blueprint must be blocked (409)
        db.RealExamSessionShifts.Add(new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 101",
            StartTime = DateTime.UtcNow.AddDays(2),
            EndTime = DateTime.UtcNow.AddDays(2).AddHours(1),
            IsExamPublished = true,
            Status = "scheduled"
        });
        await db.SaveChangesAsync();

        var blocked = await workflow.Handle(
            new ExamPreparationCommand(
                session.Id,
                head.Id,
                UserRole.DepartmentHead,
                PreparationAction.SwitchBlueprint,
                TargetStructureId: v1.Id),
            default);
        blocked.IsSuccess.Should().BeFalse();
        blocked.Error.Should().Contain("CONFLICT");
    }

    [Fact]
    public async Task GetExamPreparation_FiltersApprovedSetCountByEffectiveBlueprint_AndExposesOutdatedFlag()
    {
        await using var db = CreateContext();
        var head = new User { Email = "head@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var officer = new User { Email = "eo@test.local", FullName = "Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "PRN221", Name = "PRN", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var v1 = new ExamStructure { CourseId = course.Id, Name = "V1", Version = 1, StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 20, IsActive = false };
        var v2 = new ExamStructure { CourseId = course.Id, Name = "V2", Version = 2, ParentStructureId = v1.Id, StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var session = new OfficialExamSession
        {
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = v1.Id,
            Title = "PRN221 FE",
            ExamDate = new DateOnly(2026, 12, 20),
            Status = "scheduled",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            CreatedBy = officer.Id,
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow,
            RequiredSetCount = 2,
            PreparationDeadline = DateTime.UtcNow.AddDays(5)
        };
        db.Users.AddRange(head, officer);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.ExamStructures.AddRange(v1, v2);
        db.OfficialExamSessions.Add(session);
        db.ExamSets.AddRange(
            new ExamSet { CourseId = course.Id, StructureId = v1.Id, SetCode = "V1-SET1", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = head.Id },
            new ExamSet { CourseId = course.Id, StructureId = v2.Id, SetCode = "V2-SET1", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = head.Id },
            new ExamSet { CourseId = course.Id, StructureId = v2.Id, SetCode = "V2-SET2", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = head.Id });
        await db.SaveChangesAsync();

        var result = await new GetExamPreparationQueryHandler(db).Handle(
            new GetExamPreparationQuery(session.Id, head.Id, UserRole.DepartmentHead),
            default);
        result.IsSuccess.Should().BeTrue(result.Error);

        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(result.Value));
        var item = doc.RootElement.EnumerateArray().Single();
        item.GetProperty("ApprovedSetCount").GetInt32().Should().Be(1);
        item.GetProperty("IsUsingOutdatedBlueprint").GetBoolean().Should().BeTrue();
        item.GetProperty("ActiveCourseBlueprintId").GetGuid().Should().Be(v2.Id);
        item.GetProperty("ActiveCourseBlueprintVersion").GetInt32().Should().Be(2);
    }

    [Fact]
    public async Task GetExamStructures_OrdersByVersionDescendingBeforeCreatedAt()
    {
        await using var db = CreateContext();
        var head = new User { Email = "head@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "CSD201", Name = "DSA", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var v1NewerTimestamp = new ExamStructure
        {
            CourseId = course.Id,
            Name = "V1",
            Version = 1,
            StructureKind = ExamStructureKind.Official,
            CreatedAt = DateTime.UtcNow.AddHours(2),
            IsActive = false
        };
        var v2OlderTimestamp = new ExamStructure
        {
            CourseId = course.Id,
            Name = "V2",
            Version = 2,
            ParentStructureId = v1NewerTimestamp.Id,
            StructureKind = ExamStructureKind.Official,
            CreatedAt = DateTime.UtcNow.AddHours(-2),
            IsActive = true
        };
        db.Users.Add(head);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.ExamStructures.AddRange(v1NewerTimestamp, v2OlderTimestamp);
        await db.SaveChangesAsync();

        var res = await new GetExamStructuresQueryHandler(db).Handle(
            new GetExamStructuresQuery(CourseId: course.Id, StructureId: null, IsActive: null, ActorUserId: head.Id, ActorRole: UserRole.DepartmentHead, MockOnly: false),
            default);
        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value!.Select(x => x.Version).Should().Equal(2, 1);
    }

    [Fact]
    public async Task SampleSet_WithSlottedOfficialBlueprint_EnforcesSlotCoverageAndConstraints()
    {
        await using var db = CreateContext();
        var head = new User { Email = "head@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "SWT301", Name = "Testing", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo1 = new CourseClo { CourseId = course.Id, CloCode = "CLO1", Description = "CLO 1", IsActive = true };
        var qt1 = new CourseQuestionType { CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true };
        var qt2 = new CourseQuestionType { CourseId = course.Id, Code = "WRITE", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, IsActive = true };
        var structure = new ExamStructure { CourseId = course.Id, Name = "Slotted V1", Version = 1, StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
        var sec = new ExamStructureSection { StructureId = structure.Id, OrderIndex = 1, Title = "Phần 1", DurationMinutes = 30 };
        var slot1 = new ExamStructureSlot { StructureId = structure.Id, SectionId = sec.Id, GlobalOrderIndex = 1, SlotOrderInSection = 1, QuestionTypeId = qt1.Id, CloId = clo1.Id, Difficulty = "easy", MaxPoints = 5m, GradingMode = SlotGradingMode.TranscriptRubric };
        var slot2 = new ExamStructureSlot { StructureId = structure.Id, SectionId = sec.Id, GlobalOrderIndex = 2, SlotOrderInSection = 2, QuestionTypeId = qt2.Id, Difficulty = "hard", MaxPoints = 5m, GradingMode = SlotGradingMode.TextRubric };

        var rubric1 = new Rubric { CourseId = course.Id, Name = "R1", Criteria = [new RubricCriterion { CriterionName = "C1", MaxScore = 10m }] };
        var rubric2 = new Rubric { CourseId = course.Id, Name = "R2", Criteria = [new RubricCriterion { CriterionName = "C2", MaxScore = 10m }] };
        var q1 = new ExamQuestion
        {
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = qt1.Id,
            RubricId = rubric1.Id,
            Title = "Q1",
            Content = "Content 1",
            Difficulty = "easy",
            SampleAnswer = new string('A', 60),
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            SubmittedBy = head.Id
        };
        var q2 = new ExamQuestion
        {
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = qt2.Id,
            RubricId = rubric2.Id,
            Title = "Q2",
            Content = "Content 2",
            Difficulty = "hard",
            SampleAnswer = new string('B', 60),
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            SubmittedBy = head.Id
        };

        db.Users.Add(head);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseClos.Add(clo1);
        db.CourseQuestionTypes.AddRange(qt1, qt2);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(sec);
        db.ExamStructureSlots.AddRange(slot1, slot2);
        db.Rubrics.AddRange(rubric1, rubric2);
        db.ExamQuestions.AddRange(q1, q2);
        await db.SaveChangesAsync();

        var handler = new CreateExamSetCommandHandler(db);

        // Missing slot 2 -> rejected
        var incomplete = await handler.Handle(new CreateExamSetCommand(
            structure.Id, course.Id, null, "SAMPLE-BAD1", [q1.Id], head.Id, UserRole.DepartmentHead,
            AssignmentId: null, IsSampleSet: true,
            SlotAssignments: [new ExamSetSlotAssignmentInput(slot1.Id, q1.Id)]), default);
        incomplete.IsSuccess.Should().BeFalse();

        // Swapped question types -> rejected
        var wrongType = await handler.Handle(new CreateExamSetCommand(
            structure.Id, course.Id, null, "SAMPLE-BAD2", [q2.Id, q1.Id], head.Id, UserRole.DepartmentHead,
            AssignmentId: null, IsSampleSet: true,
            SlotAssignments:
            [
                new ExamSetSlotAssignmentInput(slot1.Id, q2.Id),
                new ExamSetSlotAssignmentInput(slot2.Id, q1.Id)
            ]), default);
        wrongType.IsSuccess.Should().BeFalse();

        // Exact matching slots -> succeeds
        var ok = await handler.Handle(new CreateExamSetCommand(
            structure.Id, course.Id, null, "SAMPLE-OK", [q1.Id, q2.Id], head.Id, UserRole.DepartmentHead,
            AssignmentId: null, IsSampleSet: true,
            SlotAssignments:
            [
                new ExamSetSlotAssignmentInput(slot1.Id, q1.Id),
                new ExamSetSlotAssignmentInput(slot2.Id, q2.Id)
            ]), default);
        ok.IsSuccess.Should().BeTrue(ok.Error);
        ok.Value!.Questions.Should().HaveCount(2);
    }

    [Fact]
    public async Task ManualSessionCandidates_AddAndSearch_HandlesEnrolledPriorityDuplicatesAndNotFound()
    {
        await using var db = CreateContext();
        var officer = new User { Email = "eo@test.local", FullName = "Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
        var lec = new User { Email = "lec@test.local", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var stuEnrolled = new User { Email = "se01@fpt.edu.vn", FullName = "Nguyen Van A", StudentCode = "SE180001", Role = UserRole.Student, IsActive = true };
        var stuExternal = new User { Email = "se02@fpt.edu.vn", FullName = "Tran Thi B", StudentCode = "SE180002", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "PRN231", Name = "PRN", SemesterId = semester.Id, IsActive = true };
        var cls = new Class { CourseId = course.Id, SemesterId = semester.Id, LecturerId = lec.Id, Code = "SE1801", Name = "SE1801", JoinCode = "JOIN01", IsActive = true };
        var session = new OfficialExamSession
        {
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "PRN231 FE",
            ExamDate = new DateOnly(2026, 12, 20),
            Status = "scheduled",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            CreatedBy = officer.Id
        };

        db.Users.AddRange(officer, lec, stuEnrolled, stuExternal);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.Classes.Add(cls);
        db.ClassEnrollments.Add(new ClassEnrollment { ClassId = cls.Id, StudentId = stuEnrolled.Id, Status = "enrolled" });
        db.OfficialExamSessions.Add(session);
        await db.SaveChangesAsync();

        var addHandler = new AddSessionCandidatesCommandHandler(db);
        var addRes = await addHandler.Handle(new AddSessionCandidatesCommand(
            officer.Id,
            session.Id,
            ["se180001", "SE999999"],
            [stuExternal.Id]), default);

        addRes.IsSuccess.Should().BeTrue(addRes.Error);
        addRes.Value!.AddedCount.Should().Be(2);
        addRes.Value.AddedStudentCodes.Should().BeEquivalentTo(["SE180001", "SE180002"]);
        addRes.Value.NotFoundStudentCodes.Should().Equal("SE999999");
        addRes.Value.TotalCandidateCount.Should().Be(2);

        // Adding same student again reports alreadyExists with 0 newly added
        var dupRes = await addHandler.Handle(new AddSessionCandidatesCommand(
            officer.Id,
            session.Id,
            ["SE180001"],
            null), default);
        dupRes.IsSuccess.Should().BeTrue(dupRes.Error);
        dupRes.Value!.AddedCount.Should().Be(0);
        dupRes.Value.AlreadyExistsStudentCodes.Should().Equal("SE180001");

        // Search prioritizes enrolled student and reflects IsAlreadyCandidate
        var searchRes = await new SearchOfficialExamStudentsQueryHandler(db).Handle(
            new SearchOfficialExamStudentsQuery(officer.Id, "SE1800", session.Id, 20),
            default);
        searchRes.IsSuccess.Should().BeTrue(searchRes.Error);
        searchRes.Value!.Should().HaveCount(2);
        searchRes.Value[0].StudentCode.Should().Be("SE180001");
        searchRes.Value[0].IsEnrolledInCourse.Should().BeTrue();
        searchRes.Value[0].IsAlreadyCandidate.Should().BeTrue();
        searchRes.Value[1].StudentCode.Should().Be("SE180002");
        searchRes.Value[1].IsEnrolledInCourse.Should().BeFalse();
        searchRes.Value[1].IsAlreadyCandidate.Should().BeTrue();
    }

    [Fact]
    public async Task ShiftEditAndDelete_AllowsPastStartWhenUnopened_AndRevokesUntouchedTickets_WhileBlockingUsedTickets()
    {
        await using var db = CreateContext();
        var officer = new User { Email = "eo@test.local", FullName = "Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Email = "proc@test.local", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Email = "exam@test.local", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Email = "st@fpt.edu.vn", FullName = "Student", StudentCode = "SE180010", Role = UserRole.Student, IsActive = true };
        var sessionId = Guid.NewGuid();
        var shift = new RealExamSessionShift
        {
            SessionId = sessionId,
            ShiftName = "Past Unopened",
            RoomLab = "Lab 101",
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddHours(-1),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = "scheduled",
            IsExamPublished = false
        };
        var untouchedTicket = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled
        };
        db.Users.AddRange(officer, proctor, examiner, student);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(untouchedTicket);
        await db.SaveChangesAsync();

        // Update past-start unopened shift to a new future window -> succeeds
        var updateRes = await new UpdateExamShiftCommandHandler(db).Handle(new UpdateExamShiftCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            shift.Id,
            "Rescheduled Shift",
            "Lab 202",
            DateTime.UtcNow.AddDays(2),
            DateTime.UtcNow.AddDays(2).AddHours(1),
            proctor.Id,
            examiner.Id), default);
        updateRes.IsSuccess.Should().BeTrue(updateRes.Error);

        // Move StartTime back to past -> deleting a shift whose StartTime has already arrived is blocked unless AllowPastStartIfUnopened=true
        shift.StartTime = DateTime.UtcNow.AddMinutes(-30);
        shift.EndTime = DateTime.UtcNow.AddMinutes(30);
        await db.SaveChangesAsync();

        var blockedPastStartDelete = await new DeleteExamShiftCommandHandler(db).Handle(
            new DeleteExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, RevokeUnusedTickets: true, AllowPastStartIfUnopened: false),
            default);
        blockedPastStartDelete.IsSuccess.Should().BeFalse();
        blockedPastStartDelete.Error.Should().Be(ShiftMutationErrors.AlreadyStarted);

        // Move StartTime back to the future to test deleting an upcoming unopened shift with unused vs used tickets
        shift.StartTime = DateTime.UtcNow.AddDays(2);
        shift.EndTime = DateTime.UtcNow.AddDays(2).AddHours(1);
        untouchedTicket.CheckInPhotoCapturedAt = DateTime.UtcNow.AddMinutes(-5);
        await db.SaveChangesAsync();

        var blockedUsed = await new DeleteExamShiftCommandHandler(db).Handle(
            new DeleteExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, RevokeUnusedTickets: true, AllowPastStartIfUnopened: false),
            default);
        blockedUsed.IsSuccess.Should().BeFalse();

        // Reset CheckInPhotoCapturedAt so ticket is truly untouched -> RevokeUnusedTickets=true deletes upcoming shift + revokes ticket
        untouchedTicket.CheckInPhotoCapturedAt = null;
        await db.SaveChangesAsync();

        var deleted = await new DeleteExamShiftCommandHandler(db).Handle(
            new DeleteExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, RevokeUnusedTickets: true, AllowPastStartIfUnopened: false),
            default);
        deleted.IsSuccess.Should().BeTrue(deleted.Error);
        (await db.RealExamSessionShifts.CountAsync()).Should().Be(0);
        (await db.StudentExamTickets.CountAsync()).Should().Be(0);
        (await db.AuditLogs.AnyAsync(a => a.Action == "OFFICIAL_SHIFT_DELETED_WITH_UNUSED_TICKETS")).Should().BeTrue();
    }

    [Fact]
    public async Task SwitchBlueprint_DetachesArchivedDraftExamSets_AndConfigureChainsOffLatestAfterReactivatingV1()
    {
        await using var db = CreateContext();
        var head = new User { Email = "head-rt@test.local", FullName = "Head RT", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Email = "lec-rt@test.local", FullName = "Lec RT", Role = UserRole.Lecturer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "PRN231", Name = "PRN", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { CourseId = course.Id, CloCode = "CLO1", Description = "Desc", IsActive = true };
        var qt = new CourseQuestionType { CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true };

        var v1 = new ExamStructure { CourseId = course.Id, Name = "V1", Version = 1, StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = false };
        var s1 = new ExamStructureSection { StructureId = v1.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var sl1 = new ExamStructureSlot { StructureId = v1.Id, SectionId = s1.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qt.Id, MaxPoints = 10m };

        var v2 = new ExamStructure { CourseId = course.Id, Name = "V2", Version = 2, ParentStructureId = v1.Id, StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var s2 = new ExamStructureSection { StructureId = v2.Id, OrderIndex = 1, Title = "Part 1 v2", DurationMinutes = 30 };
        var sl2 = new ExamStructureSlot { StructureId = v2.Id, SectionId = s2.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qt.Id, MaxPoints = 10m };

        var session = new OfficialExamSession
        {
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = v1.Id,
            Title = "FE PRN",
            ExamDate = new(2026, 12, 20),
            Status = "scheduled",
            PreparationRequestedBy = head.Id,
            PreparationRequestedAt = DateTime.UtcNow,
            RequiredSetCount = 2,
            PreparationDeadline = DateTime.UtcNow.AddDays(10)
        };
        var assignment = new ExamAuthoringAssignment { CourseId = course.Id, SessionId = session.Id, StructureId = v1.Id, LecturerId = lecturer.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(5) };
        var archivedDraftSet = new ExamSet { CourseId = course.Id, StructureId = v1.Id, AssignmentId = assignment.Id, SetCode = "ARCH-DRAFT", Status = ExamSetStatus.Draft, IsActive = false, CreatedBy = lecturer.Id };
        // Also reference v1 so PreparationAction.Configure creates a new version instead of updating in place
        var v1OfficialSet = new ExamSet { CourseId = course.Id, StructureId = v1.Id, SetCode = "V1-OFF", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = head.Id };

        db.Users.AddRange(head, lecturer);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseQuestionTypes.Add(qt);
        db.ExamStructures.AddRange(v1, v2);
        db.ExamStructureSections.AddRange(s1, s2);
        db.ExamStructureSlots.AddRange(sl1, sl2);
        db.OfficialExamSessions.Add(session);
        db.ExamAuthoringAssignments.Add(assignment);
        db.ExamSets.AddRange(archivedDraftSet, v1OfficialSet);
        await db.SaveChangesAsync();

        // 1. SwitchBlueprint migrates assignment and detaches archived draft ExamSet (avoids PG FK 23503)
        var switchRes = await new ExamPreparationCommandHandler(db).Handle(
            new ExamPreparationCommand(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.SwitchBlueprint, TargetStructureId: v2.Id),
            default);
        switchRes.IsSuccess.Should().BeTrue(switchRes.Error);

        var reloadedArchived = await db.ExamSets.AsNoTracking().SingleAsync(e => e.Id == archivedDraftSet.Id);
        reloadedArchived.AssignmentId.Should().BeNull();
        var migratedAssignment = await db.ExamAuthoringAssignments.AsNoTracking().SingleAsync(a => a.SessionId == session.Id);
        migratedAssignment.StructureId.Should().Be(v2.Id);

        // 2. Reactivate v1, then run PreparationAction.Configure -> must chain v3 off v2 (not collide on v2/parent=v1)
        var activateV1 = await new ActivateOfficialBlueprintVersionCommandHandler(db).Handle(
            new ActivateOfficialBlueprintVersionCommand(course.Id, v1.Id, head.Id, UserRole.DepartmentHead), default);
        activateV1.IsSuccess.Should().BeTrue(activateV1.Error);

        var configureRes = await new ExamPreparationCommandHandler(db).Handle(
            new ExamPreparationCommand(
                session.Id,
                head.Id,
                UserRole.DepartmentHead,
                PreparationAction.Configure,
                Blueprint: new("Configured V3", 1, 30, 0, 1, 0, [clo.Id])),
            default);
        configureRes.IsSuccess.Should().BeTrue(configureRes.Error);

        var v3 = await db.ExamStructures.AsNoTracking()
            .Where(s => s.CourseId == course.Id && s.StructureKind == ExamStructureKind.Official)
            .OrderByDescending(s => s.Version)
            .FirstAsync();
        v3.Version.Should().Be(3);
        v3.ParentStructureId.Should().Be(v2.Id);
        v3.IsActive.Should().BeTrue();
    }

    [Fact]
    public async Task ManualCandidates_AndShiftMutations_EnforceEdgeCaseGuards_403_409_422()
    {
        await using var db = CreateContext();
        var officer = new User { Email = "eo-edge@test.local", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var studentActor = new User { Email = "stu-edge@test.local", FullName = "Student", StudentCode = "SE189999", Role = UserRole.Student, IsActive = true };
        var proctor = new User { Email = "proc-edge@test.local", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Email = "exam-edge@test.local", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "SWD392", Name = "SWD", SemesterId = semester.Id, IsActive = true };
        var completedSession = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "Done", ExamDate = new(2026, 12, 1), Status = "completed" };
        var scheduledSession = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "Open", ExamDate = new(2026, 12, 20), Status = "scheduled" };

        var pastShift = new RealExamSessionShift
        {
            SessionId = scheduledSession.Id,
            ShiftName = "Past Shift",
            RoomLab = "Lab 1",
            StartTime = DateTime.UtcNow.AddMinutes(-20),
            EndTime = DateTime.UtcNow.AddMinutes(40),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = "scheduled",
            IsExamPublished = false,
            MaxSeats = 10
        };
        var s2 = new User { Email = "stu2@test.local", FullName = "Student 2", StudentCode = "SE189998", Role = UserRole.Student, IsActive = true };
        var ticket1 = new StudentExamTicket { ShiftId = pastShift.Id, StudentId = studentActor.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var ticket2 = new StudentExamTicket { ShiftId = pastShift.Id, StudentId = s2.Id, SeatNumber = 2, Status = ExamTicketStatus.Scheduled };

        db.Users.AddRange(officer, studentActor, s2, proctor, examiner);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.OfficialExamSessions.AddRange(completedSession, scheduledSession);
        db.RealExamSessionShifts.Add(pastShift);
        db.StudentExamTickets.AddRange(ticket1, ticket2);
        await db.SaveChangesAsync();

        var addHandler = new AddSessionCandidatesCommandHandler(db);

        // 403 non-officer
        (await addHandler.Handle(new AddSessionCandidatesCommand(studentActor.Id, scheduledSession.Id, ["SE189999"], null), default))
            .Error.Should().Contain("FORBIDDEN");

        // 409 non-scheduled session
        (await addHandler.Handle(new AddSessionCandidatesCommand(officer.Id, completedSession.Id, ["SE189999"], null), default))
            .Error.Should().Contain("CONFLICT");

        // 422 batch > 200
        var overLimitCodes = Enumerable.Range(1, 201).Select(i => $"SE{i:D6}").ToList();
        (await addHandler.Handle(new AddSessionCandidatesCommand(officer.Id, scheduledSession.Id, overLimitCodes, null), default))
            .Error.Should().Contain("UNPROCESSABLE");

        // 422 all unknown codes
        (await addHandler.Handle(new AddSessionCandidatesCommand(officer.Id, scheduledSession.Id, ["UNKNOWN999"], null), default))
            .Error.Should().Contain("UNPROCESSABLE");

        // DeleteExamShift without opt-in flags must block past start & tickets
        var deleteHandler = new DeleteExamShiftCommandHandler(db);
        (await deleteHandler.Handle(new DeleteExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, pastShift.Id, RevokeUnusedTickets: false, AllowPastStartIfUnopened: true), default))
            .IsSuccess.Should().BeFalse();
        (await deleteHandler.Handle(new DeleteExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, pastShift.Id, RevokeUnusedTickets: true, AllowPastStartIfUnopened: false), default))
            .IsSuccess.Should().BeFalse();

        // UpdateExamShift blocks reducing MaxSeats below allocated tickets (2) and blocks past new start time
        var updateHandler = new UpdateExamShiftCommandHandler(db);
        var tooSmall = await updateHandler.Handle(new UpdateExamShiftCommand(
            officer.Id, UserRole.ExaminationOfficer, pastShift.Id, "Past Shift", "Lab 1",
            DateTime.UtcNow.AddDays(2), DateTime.UtcNow.AddDays(2).AddHours(1), proctor.Id, examiner.Id, MaxSeats: 1), default);
        tooSmall.IsSuccess.Should().BeFalse();

        var pastNewStart = await updateHandler.Handle(new UpdateExamShiftCommand(
            officer.Id, UserRole.ExaminationOfficer, pastShift.Id, "Past Shift", "Lab 1",
            DateTime.UtcNow.AddHours(-2), DateTime.UtcNow.AddHours(-1), proctor.Id, examiner.Id, MaxSeats: 10), default);
        pastNewStart.IsSuccess.Should().BeFalse();
    }
}
