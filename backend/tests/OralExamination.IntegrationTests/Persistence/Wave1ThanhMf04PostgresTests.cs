using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.ApproveExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.CurateExamQuestionBank;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class Wave1ThanhMf04PostgresTests(PostgresFixture fixture)
{
    private const string ValidSampleAnswer = "A comprehensive model answer explaining the core architectural concepts and concrete trade-offs in detail.";

    private static Rubric BuildRubric(Guid courseId)
    {
        var rubric = new Rubric { CourseId = courseId, Name = "PG Rubric", Description = "Rubric", TotalMaxScore = 10m, IsActive = true };
        rubric.Criteria.Add(new RubricCriterion { RubricId = rubric.Id, CriterionName = "Content", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 });
        rubric.Criteria.Add(new RubricCriterion { RubricId = rubric.Id, CriterionName = "Delivery", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 });
        return rubric;
    }

    [Fact]
    public async Task P0_4_And_P1_1_BlueprintAutoVersioning_WithArchivedIsSampleSetAndAssignments_ZeroPostgresFk23503()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var db = database.CreateContext();
        var academic = await TestData.AcademicAsync(db);
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var head = new User { Email = $"dh.{suffix}@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var officer = new User { Email = $"eo.{suffix}@test.local", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        db.Users.AddRange(head, officer);
        academic.Course.DepartmentHeadUserId = head.Id;
        db.CourseLecturers.Add(new CourseLecturer { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, LecturerUserId = academic.Lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        var qt = new CourseQuestionType { CourseId = academic.Course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
        db.CourseQuestionTypes.Add(qt);
        db.RubricCriteria.AddRange(
            new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Concept", MaxScore = 6m, Weight = 0.6m, OrderIndex = 1 },
            new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Example", MaxScore = 4m, Weight = 0.4m, OrderIndex = 2 });
        var q1 = new ExamQuestion { CourseId = academic.Course.Id, CloId = academic.Clo.Id, QuestionType = qt, RubricId = academic.Rubric.Id, Title = "Q1", Content = "Content 1", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var q2 = new ExamQuestion { CourseId = academic.Course.Id, CloId = academic.Clo.Id, QuestionType = qt, RubricId = academic.Rubric.Id, Title = "Q2", Content = "Content 2", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var session = new OfficialExamSession
        {
            CourseId = academic.Course.Id,
            SemesterId = academic.Course.SemesterId,
            Title = "PG FE",
            ExamDate = new(2026, 12, 20),
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddDays(-1),
            PreparationDeadline = DateTime.UtcNow.AddDays(5),
            RequiredSetCount = 2
        };
        db.AddRange(q1, q2, session);
        await db.SaveChangesAsync();

        var bpHandler = new SaveOfficialBlueprintCommandHandler(db);
        var v1Save = await bpHandler.Handle(
            new SaveOfficialBlueprintCommand(academic.Course.Id, new SaveOfficialBlueprintRequest
            {
                Name = "PG BP v1",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 20,
                        Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qt.Id, CloId = academic.Clo.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric }]
                    }
                ]
            }, head.Id, UserRole.DepartmentHead),
            default);
        v1Save.IsSuccess.Should().BeTrue(v1Save.Error);
        var v1Id = v1Save.Value!.Blueprint.Id;
        var v1SlotId = v1Save.Value.Blueprint.Sections[0].Slots[0].Id;

        // CreateExamSet rejects IsSampleSet = true
        var sampleCreate = await new CreateExamSetCommandHandler(db).Handle(
            new CreateExamSetCommand(v1Id, academic.Course.Id, null, "PG-SAMPLE-BAD", [q1.Id], academic.Lecturer.Id, UserRole.Lecturer, IsSampleSet: true),
            default);
        sampleCreate.IsSuccess.Should().BeFalse();
        sampleCreate.Error.Should().StartWith("FORBIDDEN:");

        // Legacy archived IsSampleSet = true ExamSet pointing directly to v1SlotId + an assignment on v1
        var legacySampleSet = new ExamSet
        {
            CourseId = academic.Course.Id,
            StructureId = v1Id,
            SetCode = "LEGACY-ARCHIVED-SAMPLE",
            Status = ExamSetStatus.Draft,
            IsSampleSet = true,
            IsActive = false,
            CreatedBy = head.Id,
            ExamSetQuestions = [new ExamSetQuestion { StructureSlotId = v1SlotId, ExamQuestionId = q1.Id, SourceQuestionId = q1.Id, OrderIndex = 1 }]
        };
        var flow = new ExamPreparationCommandHandler(db);
        session.ExamStructureId = v1Id;
        db.ExamSets.Add(legacySampleSet);
        await db.SaveChangesAsync();

        var assignRes = await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.Assign,
            Assignment: new(v1Id, academic.Lecturer.Id, 2, DateTime.UtcNow.AddDays(3))), default);
        assignRes.IsSuccess.Should().BeTrue(assignRes.Error);
        var assignment = await db.ExamAuthoringAssignments.SingleAsync(a => a.SessionId == session.Id);

        var setV1 = await new CreateExamSetCommandHandler(db).Handle(
            new CreateExamSetCommand(v1Id, academic.Course.Id, session.Id, "PG-V1-1", [q1.Id], academic.Lecturer.Id, UserRole.Lecturer, assignment.Id),
            default);
        setV1.IsSuccess.Should().BeTrue(setV1.Error);
        (await new SubmitExamSetForReviewCommandHandler(db).Handle(new(setV1.Value!.Id, academic.Lecturer.Id, UserRole.Lecturer), default)).IsSuccess.Should().BeTrue();

        // Editing v1 must NOT fail with PG 23503 FK error; it auto-versions to v2
        var v2Save = await bpHandler.Handle(
            new SaveOfficialBlueprintCommand(academic.Course.Id, new SaveOfficialBlueprintRequest
            {
                StructureId = v1Id,
                Name = "PG BP v2",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 25,
                        Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qt.Id, CloId = academic.Clo.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric }]
                    }
                ]
            }, head.Id, UserRole.DepartmentHead),
            default);
        v2Save.IsSuccess.Should().BeTrue(v2Save.Error);
        v2Save.Value!.CreatedNewVersion.Should().BeTrue();
        var v2Id = v2Save.Value.Blueprint.Id;

        var sw = await flow.Handle(
            new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.SwitchBlueprint, TargetStructureId: v2Id),
            default);
        sw.IsSuccess.Should().BeTrue(sw.Error);

        var outdatedApprove = await new ApproveExamSetCommandHandler(db).Handle(new(setV1.Value.Id, "OK", head.Id, UserRole.DepartmentHead), default);
        outdatedApprove.IsSuccess.Should().BeFalse();
        outdatedApprove.Error.Should().Contain("ASSIGNMENT_BLUEPRINT_OUTDATED");

        var reduceRes = await flow.Handle(new(assignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateAssignment,
            AssignmentUpdate: new(1, DateTime.UtcNow.AddDays(3))), default);
        reduceRes.IsSuccess.Should().BeTrue(reduceRes.Error);
    }

    [Fact]
    public async Task P0_2_And_P0_5_HandoverIncrease_ShiftSync_AndTicketMoveDemandCheck_WorkOnPostgres()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var db = database.CreateContext();
        var academic = await TestData.AcademicAsync(db);
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var head = new User { Email = $"dh.{suffix}@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var officer = new User { Email = $"eo.{suffix}@test.local", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var p1 = new User { Email = $"p1.{suffix}@test.local", FullName = "P1", Role = UserRole.Proctor, IsActive = true };
        var p2 = new User { Email = $"p2.{suffix}@test.local", FullName = "P2", Role = UserRole.Proctor, IsActive = true };
        var p3 = new User { Email = $"p3.{suffix}@test.local", FullName = "P3", Role = UserRole.Proctor, IsActive = true };
        academic.Course.DepartmentHeadUserId = head.Id;
        db.CourseLecturers.Add(new CourseLecturer { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, LecturerUserId = academic.Lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        var qt = new CourseQuestionType { CourseId = academic.Course.Id, Code = "ORAL", Name = "Oral", IsActive = true, CreatedBy = head.Id };
        db.AddRange(head, officer, p1, p2, p3, qt);
        db.RubricCriteria.AddRange(
            new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Concept", MaxScore = 6m, Weight = 0.6m, OrderIndex = 1 },
            new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Example", MaxScore = 4m, Weight = 0.4m, OrderIndex = 2 });
        var q1 = new ExamQuestion { CourseId = academic.Course.Id, CloId = academic.Clo.Id, QuestionType = qt, RubricId = academic.Rubric.Id, Title = "Q1", Content = "Content 1", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var q2 = new ExamQuestion { CourseId = academic.Course.Id, CloId = academic.Clo.Id, QuestionType = qt, RubricId = academic.Rubric.Id, Title = "Q2", Content = "Content 2", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var session = new OfficialExamSession
        {
            CourseId = academic.Course.Id,
            SemesterId = academic.Course.SemesterId,
            Title = "PG Shared Shift",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)),
            ExamDistributionMode = ExamDistributionModes.SharedPerShift,
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddDays(-1),
            PreparationDeadline = DateTime.UtcNow.AddDays(5),
            RequiredSetCount = 1,
            ReusePercent = 30
        };
        var start = DateTime.UtcNow.Date.AddDays(2).AddHours(8);
        var end = start.AddHours(1);
        var s1 = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "R1", StartTime = start, EndTime = end, OriginalStartTime = start, OriginalEndTime = end, ProctorUserId = p1.Id, ExaminerUserId = academic.Lecturer.Id, Status = ExamShiftWindow.Scheduled, MaxSeats = 24 };
        var s2 = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "R2", StartTime = start, EndTime = end, OriginalStartTime = start, OriginalEndTime = end, ProctorUserId = p2.Id, ExaminerUserId = academic.Lecturer.Id, Status = ExamShiftWindow.Scheduled, MaxSeats = 24 };
        var s3 = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "R3", StartTime = start, EndTime = end, OriginalStartTime = start, OriginalEndTime = end, ProctorUserId = p3.Id, ExaminerUserId = academic.Lecturer.Id, Status = ExamShiftWindow.Scheduled, MaxSeats = 24 };

        db.AddRange(q1, q2, session, s1, s2, s3);
        await db.SaveChangesAsync();

        var flow = new ExamPreparationCommandHandler(db);
        (await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.Configure,
            Blueprint: new("BP", 1, 30, 0, 1, 0, [academic.Clo.Id])), default)).IsSuccess.Should().BeTrue();
        var structureId = session.ExamStructureId!.Value;
        (await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.Assign,
            Assignment: new(structureId, academic.Lecturer.Id, 1, DateTime.UtcNow.AddDays(3))), default)).IsSuccess.Should().BeTrue();

        var set1 = await new CreateExamSetCommandHandler(db).Handle(new(structureId, academic.Course.Id, session.Id, "PG-S1", [q1.Id], academic.Lecturer.Id, UserRole.Lecturer), default);
        (await new SubmitExamSetForReviewCommandHandler(db).Handle(new(set1.Value!.Id, academic.Lecturer.Id, UserRole.Lecturer), default)).IsSuccess.Should().BeTrue();
        (await new ApproveExamSetCommandHandler(db).Handle(new(set1.Value.Id, "OK", head.Id, UserRole.DepartmentHead), default)).IsSuccess.Should().BeTrue();
        var ho1 = await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver, Delivery: new([set1.Value.Id])), default);
        ho1.IsSuccess.Should().BeTrue(ho1.Error);
        var handedAt = (await db.OfficialExamSessions.AsNoTracking().SingleAsync(x => x.Id == session.Id)).HandedOverAt;

        // P0-2: Moving s3 to separate slot requires >= 2 sets while RequiredSetCount = 1 -> UNPROCESSABLE
        var shiftHandler = new UpdateExamShiftCommandHandler(db);
        var moveBlocked = await shiftHandler.Handle(
            new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, s3.Id, "Ca 2", s3.RoomLab, end.AddHours(1), end.AddHours(2), p3.Id, academic.Lecturer.Id),
            default);
        moveBlocked.IsSuccess.Should().BeFalse();
        moveBlocked.Error.Should().StartWith("UNPROCESSABLE:");

        // Open Ca 2 shift (s4) via REAL OpenExamShiftCommandHandler after handover (proves no Catch-22 deadlock on PG16)
        var p4 = new User { Email = $"p4.{suffix}@test.local", FullName = "P4", Role = UserRole.Proctor, IsActive = true };
        db.Users.Add(p4);
        await db.SaveChangesAsync();

        var openS4 = await new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator()).Handle(
            new OpenExamShiftCommand(officer.Id, session.Id, "Ca 2", "R4", end.AddHours(1), end.AddHours(2), p4.Id, academic.Lecturer.Id),
            default);
        openS4.IsSuccess.Should().BeTrue(openS4.Error);
        var s4Id = openS4.Value!.Id;

        var incReq = await flow.Handle(new(session.Id, officer.Id, UserRole.ExaminationOfficer, PreparationAction.UpdateRequest, Request: new(2, DateTime.UtcNow.AddDays(5))), default);
        incReq.IsSuccess.Should().BeTrue(incReq.Error);
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(x => x.Id == session.Id)).HandedOverAt.Should().BeNull();
        var assignment = await db.ExamAuthoringAssignments.SingleAsync(a => a.SessionId == session.Id);
        (await flow.Handle(new(assignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.UpdateAssignment, AssignmentUpdate: new(2, DateTime.UtcNow.AddDays(3))), default)).IsSuccess.Should().BeTrue();
        var set2 = await new CreateExamSetCommandHandler(db).Handle(new(structureId, academic.Course.Id, session.Id, "PG-S2", [q2.Id], academic.Lecturer.Id, UserRole.Lecturer), default);
        (await new SubmitExamSetForReviewCommandHandler(db).Handle(new(set2.Value!.Id, academic.Lecturer.Id, UserRole.Lecturer), default)).IsSuccess.Should().BeTrue();
        (await new ApproveExamSetCommandHandler(db).Handle(new(set2.Value.Id, "OK", head.Id, UserRole.DepartmentHead), default)).IsSuccess.Should().BeTrue();
        (await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.HandOver, Delivery: new([set2.Value.Id])), default)).IsSuccess.Should().BeTrue();
        var refreshedHandedAt = (await db.OfficialExamSessions.AsNoTracking().SingleAsync(x => x.Id == session.Id)).HandedOverAt;
        refreshedHandedAt.Should().NotBeNull();
        refreshedHandedAt!.Value.Should().BeOnOrAfter(handedAt!.Value);

        // P0-5: Extend s1 EndTime -> syncs s2 & s3 EndTime + OriginalEndTime
        var newEnd = end.AddMinutes(20);
        (await shiftHandler.Handle(new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, s1.Id, s1.ShiftName, s1.RoomLab, start, newEnd, p1.Id, academic.Lecturer.Id), default)).IsSuccess.Should().BeTrue();
        (await db.RealExamSessionShifts.AsNoTracking().SingleAsync(x => x.Id == s2.Id)).OriginalEndTime.Should().Be(newEnd);
        (await db.RealExamSessionShifts.AsNoTracking().SingleAsync(x => x.Id == s3.Id)).OriginalEndTime.Should().Be(newEnd);

        // P0-2: Ticket room transfer exercises CheckDemand clamping negative delta when target group (s4) is empty
        var cand = new OfficialExamCandidate { SessionId = session.Id, StudentId = academic.Student.Id, ImportedBy = officer.Id };
        var ss1 = await db.OfficialExamSessionSets.FirstAsync(x => x.SessionId == session.Id);
        var ticket = new StudentExamTicket { ShiftId = s1.Id, StudentId = academic.Student.Id, Candidate = cand, SessionSetId = ss1.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.AddRange(cand, ticket);
        await db.SaveChangesAsync();

        var moveTicket = await new UpdateExamTicketCommandHandler(db).Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, s4Id, null),
            default);
        moveTicket.IsSuccess.Should().BeTrue(moveTicket.Error);
    }

    [Fact]
    public async Task P1_7_SemesterReuseAcrossFeAndRe_AndRetakeCurationLock_WorkOnPostgres()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var db = database.CreateContext();
        var academic = await TestData.AcademicAsync(db);
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var head = new User { Email = $"dh.{suffix}@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        academic.Course.DepartmentHeadUserId = head.Id;
        db.CourseLecturers.Add(new CourseLecturer { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, LecturerUserId = academic.Lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        var qt = new CourseQuestionType { CourseId = academic.Course.Id, Code = "ORAL", Name = "Oral", IsActive = true, CreatedBy = head.Id };
        db.AddRange(head, qt);
        db.RubricCriteria.AddRange(
            new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Concept", MaxScore = 6m, Weight = 0.6m, OrderIndex = 1 },
            new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Example", MaxScore = 4m, Weight = 0.4m, OrderIndex = 2 });

        var qFe = new ExamQuestion { CourseId = academic.Course.Id, CloId = academic.Clo.Id, QuestionType = qt, RubricId = academic.Rubric.Id, Title = "FE Q", Content = "Explain locks", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.PendingCuration, SubmittedBy = academic.Lecturer.Id, IsActive = false };
        var structure = new ExamStructure { CourseId = academic.Course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, IsActive = true };
        var feSet = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "FE-1", Status = ExamSetStatus.Official, IsActive = true, ExamSetQuestions = [new ExamSetQuestion { ExamQuestion = qFe, SourceQuestionId = qFe.Id, OrderIndex = 1 }] };
        var reSet = new ExamSet { CourseId = academic.Course.Id, Structure = structure, SetCode = "RE-1", Status = ExamSetStatus.Official, IsActive = true, ExamSetQuestions = [new ExamSetQuestion { ExamQuestion = qFe, SourceQuestionId = qFe.Id, OrderIndex = 1 }] };
        var feSession = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "FE", ExamAttemptType = OfficialExamAttemptType.FinalExam, Status = "concluded", ExamDate = new(2026, 12, 10), ReusePercent = 10, RequiredSetCount = 1 };
        var reSession = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructure = structure, Title = "RE", ExamAttemptType = OfficialExamAttemptType.RetakeExam, Status = "in_progress", ExamDate = new(2026, 12, 20), ReusePercent = 10, RequiredSetCount = 1 };
        var feSessionSet = new OfficialExamSessionSet { Session = feSession, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = feSet, Structure = structure, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow.AddDays(-3) };

        db.AddRange(qFe, structure, feSet, reSet, feSession, reSession, feSessionSet);
        await db.SaveChangesAsync();

        // Reuse across FE + RE in same semester exceeds Limit(2, 10) = 1
        var reuseErr = await ExamReuseRules.ValidateHandOverReuseAsync(db, reSession, [reSet.Id], default);
        reuseErr.Should().NotBeNull();
        reuseErr.Should().Contain("REUSE_PERCENT_EXCEEDED");

        // Curate FE question blocked while active RE exists
        var curateBlocked = await new CurateExamQuestionBankCommandHandler(db).Handle(
            new CurateExamQuestionBankCommand(academic.Course.Id, [qFe.Id], BankCurationStatus.CuratedIntoBank, "Curate", head.Id, UserRole.DepartmentHead),
            default);
        curateBlocked.IsSuccess.Should().BeFalse();
        curateBlocked.Error.Should().Contain("RE_NOT_FINISHED");

        // Once RE concludes, curating succeeds (reload after ExecuteCourseBlueprintLockAsync rollback cleared ChangeTracker)
        var trackedRe = await db.OfficialExamSessions.SingleAsync(s => s.Id == reSession.Id);
        trackedRe.Status = "concluded";
        await db.SaveChangesAsync();

        var curateOk = await new CurateExamQuestionBankCommandHandler(db).Handle(
            new CurateExamQuestionBankCommand(academic.Course.Id, [qFe.Id], BankCurationStatus.CuratedIntoBank, "Curate", head.Id, UserRole.DepartmentHead),
            default);
        curateOk.IsSuccess.Should().BeTrue(curateOk.Error);
    }

    private sealed class StubStorageService(byte[] payload) : IStorageService
    {
        public Task<string> UploadFileAsync(Stream fileStream, string objectKey, string contentType) => Task.FromResult(objectKey);
        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(string objectKey, string contentType, TimeSpan expiresIn, CancellationToken cancellationToken = default)
            => Task.FromResult(new StoragePresignedUploadResult("https://example.test/up", objectKey, DateTime.UtcNow.AddMinutes(5), new Dictionary<string, string>()));
        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(string objectKey, TimeSpan expiresIn, CancellationToken cancellationToken = default)
            => Task.FromResult(new StoragePresignedDownloadResult("https://example.test/dl", objectKey, DateTime.UtcNow.AddMinutes(5)));
        public Task<Stream> OpenReadStreamAsync(string objectKey, CancellationToken cancellationToken = default)
            => Task.FromResult<Stream>(new MemoryStream(payload));
        public Task<StorageObjectMetadata?> GetObjectMetadataAsync(string objectKey, CancellationToken cancellationToken = default)
            => Task.FromResult<StorageObjectMetadata?>(new StorageObjectMetadata(objectKey, payload.Length, "audio/webm", null, DateTime.UtcNow));
        public Task<bool> ObjectExistsAsync(string objectKey, CancellationToken cancellationToken = default) => Task.FromResult(true);
        public Task<bool> VerifySha256Async(string objectKey, string expectedSha256Hex, CancellationToken cancellationToken = default) => Task.FromResult(true);
    }

    private sealed class StubSpeechToTextService(string transcript) : ISpeechToTextService
    {
        public Task<string> TranscribeAudioAsync(Stream audioStream, string fileName, CancellationToken cancellationToken = default) => Task.FromResult(transcript);
        public Task<SpeechTranscriptionResult> TranscribeDetailedAsync(Stream audioStream, string fileName, string? vocabularyHint = null, CancellationToken cancellationToken = default)
            => Task.FromResult(new SpeechTranscriptionResult(transcript, transcript, "Whisper", false, null, 0.96));
    }

    private sealed class StubPronunciationAssessmentService : IPronunciationAssessmentService
    {
        public bool IsEnabledForCourse(string? courseCode) => false;
        public Task<PronunciationAssessmentSnapshot?> AssessAsync(PronunciationAssessmentRequest request, CancellationToken cancellationToken = default)
            => Task.FromResult<PronunciationAssessmentSnapshot?>(null);
    }

    private sealed class StubAiGradingService : IAiGradingService
    {
        public List<AiGradingRequest> Requests { get; } = [];
        public Task<AiGradingResult> GradeAnswerAsync(AiGradingRequest request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            return Task.FromResult(new AiGradingResult
            {
                Score = 8.5m,
                ConfidenceScore = 0.92m,
                Feedback = "Cross-block graded",
                Details = request.Criteria.Select(c => new GradingDetailDto
                {
                    CriterionId = c.Id,
                    Score = c.MaxScore * 0.85m,
                    Comment = "OK"
                }).ToList()
            });
        }
    }

    private sealed class StubGradingQueue : IOfficialExamGradingQueue
    {
        public int Count => 0;
        public int Capacity => 100;
        public ValueTask EnqueueAsync(OfficialExamGradingTask task, CancellationToken cancellationToken = default) => ValueTask.CompletedTask;
        public async IAsyncEnumerable<OfficialExamGradingTask> ReadAllAsync([System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            await Task.CompletedTask;
            yield break;
        }
    }

    [Fact]
    public async Task P1_8_CrossSectionValidation_AndPostgresWorkerDeferralThenSttGrading()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        var audioBytes = Encoding.UTF8.GetBytes("pg-cross-block-audio");
        var audioSha = Convert.ToHexString(SHA256.HashData(audioBytes)).ToLowerInvariant();
        var aiStub = new StubAiGradingService();

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt =>
            opt.UseNpgsql(database.ConnectionString, o => { o.EnableRetryOnFailure(); o.UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery); }));
        services.AddSingleton<IStorageService>(new StubStorageService(audioBytes));
        services.AddSingleton<ISpeechToTextService>(new StubSpeechToTextService("Source spoken transcript"));
        services.AddSingleton<IPronunciationAssessmentService>(new StubPronunciationAssessmentService());
        services.AddSingleton<IAiGradingService>(aiStub);
        services.AddSingleton(Options.Create(new AzureSpeechOptions { Enabled = false }));

        await using var provider = services.BuildServiceProvider();
        Guid sourceJobId, sourceSubId, targetJobId, targetSubId;

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var academic = await TestData.AcademicAsync(db);
            var suffix = Guid.NewGuid().ToString("N")[..8];
            var head = new User { Email = $"dh.{suffix}@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
            academic.Course.DepartmentHeadUserId = head.Id;
            var qtStd = new CourseQuestionType { CourseId = academic.Course.Id, Code = "ORAL_STD", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
            var qtRepro = new CourseQuestionType { CourseId = academic.Course.Id, Code = "REPRO", Name = "Repro", ArchetypeCode = QuestionArchetype.OralReproduction, IsActive = true, CreatedBy = head.Id };
            db.AddRange(head, qtStd, qtRepro);
            db.RubricCriteria.AddRange(
                new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Concept", MaxScore = 6m, Weight = 0.6m, OrderIndex = 1 },
                new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Example", MaxScore = 4m, Weight = 0.4m, OrderIndex = 2 });
            await db.SaveChangesAsync();

            var bpHandler = new SaveOfficialBlueprintCommandHandler(db);
            // Same-section invalid (422)
            var badBp = await bpHandler.Handle(
                new SaveOfficialBlueprintCommand(academic.Course.Id, new SaveOfficialBlueprintRequest
                {
                    Name = "Bad Same Sec",
                    Sections =
                    [
                        new SaveOfficialBlueprintSectionInput
                        {
                            OrderIndex = 1,
                            Title = "P1",
                            DurationMinutes = 20,
                            Slots =
                            [
                                new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qtStd.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric },
                                new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 2, QuestionTypeId = qtRepro.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.CrossBlockCheck, ContextSourceGlobalOrderIndex = 1 }
                            ]
                        }
                    ]
                }, head.Id, UserRole.DepartmentHead),
                default);
            badBp.IsSuccess.Should().BeFalse();
            badBp.Error.Should().StartWith("UNPROCESSABLE:");

            // Cross-section valid
            var okBp = await bpHandler.Handle(
                new SaveOfficialBlueprintCommand(academic.Course.Id, new SaveOfficialBlueprintRequest
                {
                    Name = "Valid Cross Sec",
                    Sections =
                    [
                        new SaveOfficialBlueprintSectionInput
                        {
                            OrderIndex = 1,
                            Title = "P1",
                            DurationMinutes = 10,
                            Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qtStd.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric }]
                        },
                        new SaveOfficialBlueprintSectionInput
                        {
                            OrderIndex = 2,
                            Title = "P2",
                            DurationMinutes = 10,
                            Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qtRepro.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.CrossBlockCheck, ContextSourceGlobalOrderIndex = 1 }]
                        }
                    ]
                }, head.Id, UserRole.DepartmentHead),
                default);
            okBp.IsSuccess.Should().BeTrue(okBp.Error);

            var structureId = okBp.Value!.Blueprint.Id;
            var srcSlotId = okBp.Value.Blueprint.Sections[0].Slots[0].Id;
            var tgtSlotId = okBp.Value.Blueprint.Sections[1].Slots[0].Id;

            var qSrc = new ExamQuestion { CourseId = academic.Course.Id, QuestionTypeId = qtStd.Id, RubricId = academic.Rubric.Id, Title = "Src", Content = "Describe topic", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var qTgt = new ExamQuestion { CourseId = academic.Course.Id, QuestionTypeId = qtRepro.Id, RubricId = academic.Rubric.Id, Title = "Tgt", Content = "Summarize topic", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
            var set = new ExamSet
            {
                CourseId = academic.Course.Id,
                StructureId = structureId,
                SetCode = "PG-XBLK",
                Status = ExamSetStatus.Official,
                IsActive = true,
                ExamSetQuestions =
                [
                    new ExamSetQuestion { StructureSlotId = srcSlotId, ExamQuestion = qSrc, OrderIndex = 1 },
                    new ExamSetQuestion { StructureSlotId = tgtSlotId, ExamQuestion = qTgt, OrderIndex = 2 }
                ]
            };
            var session = new OfficialExamSession { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, ExamStructureId = structureId, Title = "PG XBLK", ExamDate = new(2026, 12, 20) };
            var sessionSet = new OfficialExamSessionSet { Session = session, SemesterId = academic.Course.SemesterId, CourseId = academic.Course.Id, ExamSet = set, StructureId = structureId, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow.AddHours(-1) };
            var shift = new RealExamSessionShift { Session = session, ShiftName = "Ca 1", RoomLab = "L1", StartTime = DateTime.UtcNow.AddHours(-1), EndTime = DateTime.UtcNow.AddHours(1), Status = ExamShiftWindow.InProgress };
            var cand = new OfficialExamCandidate { Session = session, StudentId = academic.Student.Id, ImportedBy = head.Id };
            var ticket = new StudentExamTicket { Shift = shift, StudentId = academic.Student.Id, Candidate = cand, SessionSet = sessionSet, SeatNumber = 1, Status = ExamTicketStatus.Submitted };

            var srcKey = $"official-exams/{session.Id}/{ticket.Id}/src.webm";
            var tgtKey = $"official-exams/{session.Id}/{ticket.Id}/tgt.webm";
            var subSrc = new ExamQuestionSubmission { Ticket = ticket, ExamQuestion = qSrc, AudioObjectKey = srcKey, AudioR2Url = srcKey, AudioHashSha256 = audioSha, GradingStatus = "pending", RecordingCount = 1 };
            var jobSrc = new GradingJob { Submission = subSrc, Status = "processing", AttemptCount = 1 };
            var subTgt = new ExamQuestionSubmission { Ticket = ticket, ExamQuestion = qTgt, AudioObjectKey = tgtKey, AudioR2Url = tgtKey, AudioHashSha256 = audioSha, GradingStatus = "pending", RecordingCount = 1 };
            var jobTgt = new GradingJob { Submission = subTgt, Status = "processing", AttemptCount = 1 };

            db.AddRange(qSrc, qTgt, set, session, sessionSet, shift, cand, ticket, subSrc, jobSrc, subTgt, jobTgt);
            await db.SaveChangesAsync();

            sourceJobId = jobSrc.Id;
            sourceSubId = subSrc.Id;
            targetJobId = jobTgt.Id;
            targetSubId = subTgt.Id;
        }

        var worker = new OfficialExamGradingWorker(
            new StubGradingQueue(),
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<OfficialExamGradingWorker>.Instance);

        // 1. Target runs before source STT finishes -> must defer cleanly & preserve AttemptCount = 0
        await worker.ProcessAsync(new OfficialExamGradingTask(targetJobId, targetSubId, ClaimedAttemptCount: 1), CancellationToken.None);
        using (var check1 = provider.CreateScope())
        {
            var db1 = check1.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var deferredJob = await db1.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == targetJobId);
            deferredJob.Status.Should().Be("pending");
            deferredJob.AttemptCount.Should().Be(0);
            deferredJob.NextAttemptAt.Should().NotBeNull();
        }

        // 2. Source runs and populates TranscriptWhisper
        await worker.ProcessAsync(new OfficialExamGradingTask(sourceJobId, sourceSubId, ClaimedAttemptCount: 1), CancellationToken.None);

        // 3. Target runs after source STT completes -> grades with TranscriptWhisper
        using (var reclaimScope = provider.CreateScope())
        {
            var db2 = reclaimScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var jobToClaim = await db2.GradingJobs.SingleAsync(j => j.Id == targetJobId);
            jobToClaim.Status = "processing";
            jobToClaim.AttemptCount = 1;
            await db2.SaveChangesAsync();
        }

        await worker.ProcessAsync(new OfficialExamGradingTask(targetJobId, targetSubId, ClaimedAttemptCount: 1), CancellationToken.None);
        using (var check2 = provider.CreateScope())
        {
            var db3 = check2.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var finalSub = await db3.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == targetSubId);
            finalSub.GradingStatus.Should().Be("ai_graded");
        }
        aiStub.Requests.Should().Contain(r => r.CrossBlockSourceText == "Source spoken transcript");
    }

    [Fact]
    public async Task P1_2_OrphanedPrivateInlineDraftWithNullStructureId_IsSoftDeletedOnRealPostgres()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var db = database.CreateContext();
        var academic = await TestData.AcademicAsync(db);
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var head = new User { Email = $"dh.{suffix}@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        academic.Course.DepartmentHeadUserId = head.Id;
        db.Users.Add(head);
        db.CourseLecturers.Add(new CourseLecturer { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, LecturerUserId = academic.Lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        var qt = new CourseQuestionType { CourseId = academic.Course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { CourseId = academic.Course.Id, CreatedBy = head.Id, Name = "PG P1-2 BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 20, IsActive = true };
        db.AddRange(qt, structure);
        db.RubricCriteria.AddRange(
            new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Concept", MaxScore = 6m, Weight = 0.6m, OrderIndex = 1 },
            new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Example", MaxScore = 4m, Weight = 0.4m, OrderIndex = 2 });

        // Mirrors real FE ExamPaperAuthoringDialog private question: StructureId = null, PendingCuration
        var qPrivateFeDraft = new ExamQuestion
        {
            CourseId = academic.Course.Id,
            StructureId = null,
            CloId = academic.Clo.Id,
            QuestionType = qt,
            RubricId = academic.Rubric.Id,
            Title = "PG Private FE Draft",
            Content = "Explain optimistic locking in PostgreSQL",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Draft,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = academic.Lecturer.Id,
            IsPaperCopy = false,
            IsActive = false
        };
        var qBankApproved = new ExamQuestion
        {
            CourseId = academic.Course.Id,
            StructureId = null,
            CloId = academic.Clo.Id,
            QuestionType = qt,
            RubricId = academic.Rubric.Id,
            Title = "PG Bank Question",
            Content = "Explain ACID isolation levels in PostgreSQL",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.BankReady,
            IsPaperCopy = false,
            IsActive = true
        };
        db.AddRange(qPrivateFeDraft, qBankApproved);
        await db.SaveChangesAsync();

        var createSet = await new CreateExamSetCommandHandler(db).Handle(
            new CreateExamSetCommand(structure.Id, academic.Course.Id, null, "PG-P12-SET", [qPrivateFeDraft.Id], academic.Lecturer.Id, UserRole.Lecturer),
            default);
        createSet.IsSuccess.Should().BeTrue(createSet.Error);
        var setId = createSet.Value!.Id;

        // Replace private inline draft with approved bank question -> both retired PaperCopy and private source must be soft-deleted in real PG16!
        var updateRes = await new UpdateExamSetCommandHandler(db).Handle(
            new UpdateExamSetCommand(setId, null, [qBankApproved.Id], academic.Lecturer.Id, UserRole.Lecturer),
            default);
        updateRes.IsSuccess.Should().BeTrue(updateRes.Error);

        var reloadedPrivate = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == qPrivateFeDraft.Id);
        reloadedPrivate.IsDeleted.Should().BeTrue();
        reloadedPrivate.IsActive.Should().BeFalse();

        var reloadedBank = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == qBankApproved.Id);
        reloadedBank.IsDeleted.Should().BeFalse();
    }

    [Fact]
    public async Task P1_1_DeleteOutdatedV1Assignment_WithTwoUncommittedDraftsSharingPrivateSource_PassesProtectExamPapersAndRetiresSharedOrphanOnPostgres()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var db = database.CreateContext();
        var academic = await TestData.AcademicAsync(db);
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var head = new User { Email = $"dh.{suffix}@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var officer = new User { Email = $"eo.{suffix}@test.local", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        academic.Course.DepartmentHeadUserId = head.Id;
        db.Users.AddRange(head, officer);
        db.CourseLecturers.Add(new CourseLecturer { CourseId = academic.Course.Id, SemesterId = academic.Course.SemesterId, LecturerUserId = academic.Lecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        var qt = new CourseQuestionType { CourseId = academic.Course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
        db.CourseQuestionTypes.Add(qt);
        db.RubricCriteria.AddRange(
            new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Concept", MaxScore = 6m, Weight = 0.6m, OrderIndex = 1 },
            new RubricCriterion { RubricId = academic.Rubric.Id, CriterionName = "Example", MaxScore = 4m, Weight = 0.4m, OrderIndex = 2 });

        var qSharedPrivate = new ExamQuestion
        {
            CourseId = academic.Course.Id,
            StructureId = null,
            CloId = academic.Clo.Id,
            QuestionType = qt,
            RubricId = academic.Rubric.Id,
            Title = "Shared Private FE Draft",
            Content = "Explain repeatable read in PostgreSQL",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Draft,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = academic.Lecturer.Id,
            IsPaperCopy = false,
            IsActive = false
        };
        var session = new OfficialExamSession
        {
            CourseId = academic.Course.Id,
            SemesterId = academic.Course.SemesterId,
            Title = "PG Outdated Delete",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(3)),
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddDays(-1),
            PreparationDeadline = DateTime.UtcNow.AddDays(5),
            RequiredSetCount = 2
        };
        db.AddRange(qSharedPrivate, session);
        await db.SaveChangesAsync();

        var bpHandler = new SaveOfficialBlueprintCommandHandler(db);
        var v1 = await bpHandler.Handle(new SaveOfficialBlueprintCommand(academic.Course.Id, new SaveOfficialBlueprintRequest
        {
            Name = "PG BP v1",
            Sections = [new SaveOfficialBlueprintSectionInput { OrderIndex = 1, Title = "Part 1", DurationMinutes = 20, Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qt.Id, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric }] }]
        }, head.Id, UserRole.DepartmentHead), default);
        v1.IsSuccess.Should().BeTrue(v1.Error);
        var v1Id = v1.Value!.Blueprint.Id;
        session.ExamStructureId = v1Id;
        await db.SaveChangesAsync();

        var flow = new ExamPreparationCommandHandler(db);
        (await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.Assign, Assignment: new(v1Id, academic.Lecturer.Id, 2, DateTime.UtcNow.AddDays(3))), default)).IsSuccess.Should().BeTrue();
        var assignment = await db.ExamAuthoringAssignments.SingleAsync(a => a.SessionId == session.Id);

        var d1 = await new CreateExamSetCommandHandler(db).Handle(new CreateExamSetCommand(v1Id, academic.Course.Id, session.Id, "PG-V1-D1", [qSharedPrivate.Id], academic.Lecturer.Id, UserRole.Lecturer, assignment.Id), default);
        d1.IsSuccess.Should().BeTrue(d1.Error);
        var d2 = await new CreateExamSetCommandHandler(db).Handle(new CreateExamSetCommand(v1Id, academic.Course.Id, session.Id, "PG-V1-D2", [qSharedPrivate.Id], academic.Lecturer.Id, UserRole.Lecturer, assignment.Id), default);
        d2.IsSuccess.Should().BeTrue(d2.Error);

        // Upgrade to v2 and switch session
        var v2 = await bpHandler.Handle(new SaveOfficialBlueprintCommand(academic.Course.Id, new SaveOfficialBlueprintRequest
        {
            StructureId = v1Id,
            Name = "PG BP v2",
            Sections = [new SaveOfficialBlueprintSectionInput { OrderIndex = 1, Title = "Part 1", DurationMinutes = 25, Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = qt.Id, CloId = academic.Clo.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric }] }]
        }, head.Id, UserRole.DepartmentHead), default);
        v2.IsSuccess.Should().BeTrue(v2.Error);
        (await flow.Handle(new(session.Id, head.Id, UserRole.DepartmentHead, PreparationAction.SwitchBlueprint, TargetStructureId: v2.Value!.Blueprint.Id), default)).IsSuccess.Should().BeTrue();

        // TBM DeleteAssignment on outdated v1 with 2 uncommitted drafts sharing qSharedPrivate -> succeeds cleanly under real PG16 ProtectExamPapersAsync and retires shared private source!
        var deleteRes = await flow.Handle(new(assignment.Id, head.Id, UserRole.DepartmentHead, PreparationAction.DeleteAssignment), default);
        deleteRes.IsSuccess.Should().BeTrue(deleteRes.Error);

        (await db.ExamAuthoringAssignments.AsNoTracking().AnyAsync(a => a.Id == assignment.Id)).Should().BeFalse();
        var archived1 = await db.ExamSets.AsNoTracking().SingleAsync(s => s.Id == d1.Value!.Id);
        var archived2 = await db.ExamSets.AsNoTracking().SingleAsync(s => s.Id == d2.Value!.Id);
        archived1.IsActive.Should().BeFalse();
        archived1.AssignmentId.Should().BeNull();
        archived2.IsActive.Should().BeFalse();
        archived2.AssignmentId.Should().BeNull();

        var retiredShared = await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == qSharedPrivate.Id);
        retiredShared.IsDeleted.Should().BeTrue();
        retiredShared.IsActive.Should().BeFalse();
    }

    [Fact(DisplayName = "P0-6 (KT-15) PG16: Dời giờ cả nhóm ca SHARED_PER_SHIFT và dời ca lẻ UNIQUE_PER_STUDENT (cùng ExamDate đợt thi) trước khi Mở đề giữ tương thích 100% trigger validate_exam_distribution trên PostgreSQL 16")]
    public async Task P0_6_RescheduleUnopenedShiftsAndSessionExamDateWithDraftPapers_RespectsValidateExamDistributionTriggerOnPostgres()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var db = database.CreateContext();
        var academic = await TestData.AcademicAsync(db);
        var semester = await db.Semesters.SingleAsync(s => s.Id == academic.Course.SemesterId);
        semester.IsActive = true;
        semester.StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10));
        semester.EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));

        var suffix = Guid.NewGuid().ToString("N")[..8];
        var officer = new User { Email = $"eo.kt15.{suffix}@test.local", FullName = "EO KT15", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor1 = new User { Email = $"pr1.kt15.{suffix}@test.local", FullName = "PR1 KT15", Role = UserRole.Proctor, IsActive = true };
        var proctor2 = new User { Email = $"pr2.kt15.{suffix}@test.local", FullName = "PR2 KT15", Role = UserRole.Proctor, IsActive = true };
        var sv1 = new User { Email = $"sv1.kt15.{suffix}@test.local", FullName = "SV1 KT15", StudentCode = "SE199801", Role = UserRole.Student, IsActive = true };
        var sv2 = new User { Email = $"sv2.kt15.{suffix}@test.local", FullName = "SV2 KT15", StudentCode = "SE199802", Role = UserRole.Student, IsActive = true };
        db.Users.AddRange(officer, proctor1, proctor2, sv1, sv2);

        db.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = academic.Course.Id,
            SemesterId = semester.Id,
            LecturerUserId = academic.Lecturer.Id,
            AssignedByUserId = officer.Id,
            IsActive = true
        });

        var rubric = BuildRubric(academic.Course.Id);
        var qt = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = academic.Course.Id,
            Code = $"KT15_{suffix}",
            Name = "KT15 Oral",
            ArchetypeCode = QuestionArchetype.OralStandard,
            IsActive = true,
            CreatedBy = officer.Id
        };
        var q = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = academic.Course.Id,
            CloId = academic.Clo.Id,
            QuestionType = qt,
            Rubric = rubric,
            SubmittedBy = academic.Lecturer.Id,
            Title = "KT15 Q1",
            Content = "Explain distributed transaction locks.",
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.BankReady,
            IsActive = true
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = academic.Course.Id,
            CreatedBy = officer.Id,
            Name = "KT15 BP",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 1,
            MediumCount = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        var set = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = academic.Course.Id,
            StructureId = structure.Id,
            SetCode = "KT15-SET-01",
            Status = ExamSetStatus.Official,
            CreatedBy = academic.Lecturer.Id,
            IsActive = true
        };

        var startUtc = DateTime.UtcNow.Date.AddDays(3).AddHours(8);
        var endUtc = startUtc.AddHours(1);

        // 1) SHARED_PER_SHIFT session with 2 rooms sharing KT15-SET-01 -> moving StartTime+EndTime of Room 1 syncs Room 2 & updates Session ExamDate!
        var sharedSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = academic.Course.Id,
            SemesterId = semester.Id,
            ExamStructureId = structure.Id,
            Title = "FE ENT KT15",
            ExamDate = DateOnly.FromDateTime(startUtc),
            ExamDistributionMode = ExamDistributionModes.SharedPerShift,
            RequiredSetCount = 1,
            HandedOverAt = DateTime.UtcNow
        };
        var sharedSs = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = sharedSession.Id,
            SemesterId = semester.Id,
            CourseId = academic.Course.Id,
            ExamSetId = set.Id,
            StructureId = structure.Id,
            HandedOverBy = officer.Id,
            HandedOverAt = DateTime.UtcNow
        };
        var shRoom1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sharedSession.Id, ShiftName = "Ca 1 - P1", RoomLab = "Lab 401", StartTime = startUtc, EndTime = endUtc, OriginalStartTime = startUtc, OriginalEndTime = endUtc, ProctorUserId = proctor1.Id, ExaminerUserId = academic.Lecturer.Id, Status = "scheduled" };
        var shRoom2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sharedSession.Id, ShiftName = "Ca 1 - P2", RoomLab = "Lab 402", StartTime = startUtc, EndTime = endUtc, OriginalStartTime = startUtc, OriginalEndTime = endUtc, ProctorUserId = proctor2.Id, ExaminerUserId = academic.Lecturer.Id, Status = "scheduled" };
        var c1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sharedSession.Id, StudentId = sv1.Id, ImportedBy = officer.Id };
        var c2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sharedSession.Id, StudentId = sv2.Id, ImportedBy = officer.Id };
        db.AddRange(qt, q, structure, set, sharedSession, sharedSs, shRoom1, shRoom2, c1, c2);
        await db.SaveChangesAsync();

        var t1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shRoom1.Id, StudentId = sv1.Id, CandidateId = c1.Id, SessionSetId = sharedSs.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var t2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shRoom2.Id, StudentId = sv2.Id, CandidateId = c2.Id, SessionSetId = sharedSs.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.StudentExamTickets.AddRange(t1, t2);
        await db.SaveChangesAsync();

        // Postpone session ExamDate by +1 day while unopened shifts & draft tickets exist
        var postponedStartUtc = startUtc.AddDays(1).AddHours(2);
        var postponedEndUtc = postponedStartUtc.AddMinutes(75);
        var updateSessionRes = await new OralExamination.Application.Features.OfficialExams.Commands.UpdateOfficialExamSession.UpdateOfficialExamSessionCommandHandler(db)
            .Handle(new(officer.Id, UserRole.ExaminationOfficer, sharedSession.Id, structure.Id, "FE ENT KT15 Dời Lịch", DateOnly.FromDateTime(postponedStartUtc), ExamInputMode.VoiceOnly, 60), default);
        updateSessionRes.IsSuccess.Should().BeTrue(updateSessionRes.Error);

        // Postpone Room 1 StartTime+EndTime -> syncs Room 2 StartTime+EndTime+OriginalStartTime+OriginalEndTime & keeps draft papers intact!
        var updateShiftRes = await new UpdateExamShiftCommandHandler(db).Handle(
            new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, shRoom1.Id, shRoom1.ShiftName, shRoom1.RoomLab, postponedStartUtc, postponedEndUtc, proctor1.Id, academic.Lecturer.Id),
            default);
        updateShiftRes.IsSuccess.Should().BeTrue(updateShiftRes.Error);

        var reloadedRoom2 = await db.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shRoom2.Id);
        reloadedRoom2.StartTime.Should().Be(postponedStartUtc);
        reloadedRoom2.OriginalStartTime.Should().Be(postponedStartUtc);
        reloadedRoom2.EndTime.Should().Be(postponedEndUtc);
        (await db.StudentExamTickets.AsNoTracking().CountAsync(t => (t.Id == t1.Id || t.Id == t2.Id) && t.SessionSetId == sharedSs.Id)).Should().Be(2);

        // 2) UNIQUE_PER_STUDENT session with 2 rooms sharing same ExamSetId in same window -> moving Room B alone clears Room B's draft paper so validate_exam_distribution() succeeds on PG16!
        var setUnique = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = academic.Course.Id,
            StructureId = structure.Id,
            SetCode = "KT15-SE-01",
            Status = ExamSetStatus.Official,
            CreatedBy = academic.Lecturer.Id,
            IsActive = true
        };
        var seStart = startUtc.AddDays(4);
        var seEnd = seStart.AddHours(1);
        var uniqueSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = academic.Course.Id,
            SemesterId = semester.Id,
            ExamStructureId = structure.Id,
            Title = "RE SE KT15",
            ExamAttemptType = "RE",
            ExamDate = DateOnly.FromDateTime(seStart),
            ExamDistributionMode = ExamDistributionModes.UniquePerStudent,
            RequiredSetCount = 2,
            HandedOverAt = DateTime.UtcNow
        };
        var uniqueSs = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = uniqueSession.Id,
            SemesterId = semester.Id,
            CourseId = academic.Course.Id,
            ExamSetId = setUnique.Id,
            StructureId = structure.Id,
            HandedOverBy = officer.Id,
            HandedOverAt = DateTime.UtcNow
        };
        var seRoomA = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = uniqueSession.Id, ShiftName = "Ca SE - P1", RoomLab = "Lab 501", StartTime = seStart, EndTime = seEnd, OriginalStartTime = seStart, OriginalEndTime = seEnd, ProctorUserId = proctor1.Id, ExaminerUserId = academic.Lecturer.Id, Status = "scheduled" };
        var seRoomB = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = uniqueSession.Id, ShiftName = "Ca SE - P2", RoomLab = "Lab 502", StartTime = seStart, EndTime = seEnd, OriginalStartTime = seStart, OriginalEndTime = seEnd, ProctorUserId = proctor2.Id, ExaminerUserId = academic.Lecturer.Id, Status = "scheduled" };
        var uc1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = uniqueSession.Id, StudentId = sv1.Id, ImportedBy = officer.Id };
        var uc2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = uniqueSession.Id, StudentId = sv2.Id, ImportedBy = officer.Id };
        db.AddRange(setUnique, uniqueSession, uniqueSs, seRoomA, seRoomB, uc1, uc2);
        await db.SaveChangesAsync();

        var utA = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = seRoomA.Id, StudentId = sv1.Id, CandidateId = uc1.Id, SessionSetId = uniqueSs.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var utB = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = seRoomB.Id, StudentId = sv2.Id, CandidateId = uc2.Id, SessionSetId = uniqueSs.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.StudentExamTickets.AddRange(utA, utB);
        await db.SaveChangesAsync();

        var moveRoomBRes = await new UpdateExamShiftCommandHandler(db).Handle(
            new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, seRoomB.Id, "Ca SE 2 - P2", seRoomB.RoomLab, seStart.AddHours(3), seEnd.AddHours(3), proctor2.Id, academic.Lecturer.Id),
            default);
        moveRoomBRes.IsSuccess.Should().BeTrue(moveRoomBRes.Error);

        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == utA.Id)).SessionSetId.Should().Be(uniqueSs.Id);
        var clearedUtB = await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == utB.Id);
        clearedUtB.SessionSetId.Should().BeNull();
        clearedUtB.ExamCode.Should().BeNull();
    }
}
