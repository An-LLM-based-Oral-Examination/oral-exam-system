using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSlot;
using OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Milestone6BeRegressionTests
{
    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc));
    }

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"m6-reg-{Guid.NewGuid():N}")
            .Options);

    private static User MakeUser(string role, string tag, string? studentCode = null, bool isActive = true) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{tag}-{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"User {tag}",
        StudentCode = studentCode,
        Role = role,
        IsActive = isActive
    };

    [Fact(DisplayName = "M6-BE-01: CompleteTicketSlot lazy-creates TicketSlotState for untimed slot in active section and succeeds instead of 404")]
    public async Task CompleteTicketSlot_UntimedSlotInActiveSection_LazyCreatesSlotStateAndSucceeds()
    {
        await using var db = CreateDb();
        var nowUtc = new DateTime(2026, 12, 16, 4, 0, 0, DateTimeKind.Utc);
        var clock = new FixedTimeProvider(nowUtc.AddSeconds(25));

        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-slot");
        var head = MakeUser(UserRole.DepartmentHead, "dh-slot");
        var lecturer = MakeUser(UserRole.Lecturer, "lec-slot");
        var student = MakeUser(UserRole.Student, "sv-slot", "SE180901");

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Oral", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL_UNTIMED", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }]
        };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Untimed BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 20, IsActive = true };
        var section1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 10, HasStrictSlotTimers = false, AllowSlotCarryOver = false };
        var section2 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 2, Title = "Part 2", DurationMinutes = 10, HasStrictSlotTimers = false, AllowSlotCarryOver = false };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section1.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5.00m, MaxAudioPlays = null };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section2.Id, SlotOrderInSection = 1, GlobalOrderIndex = 2, QuestionTypeId = qType.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 5.00m, MaxAudioPlays = null };

        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q1", Content = "Explain", SampleAnswer = new string('A', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, IsPaperCopy = true, IsActive = true };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q2", Content = "Describe", SampleAnswer = new string('B', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, IsPaperCopy = true, IsActive = true };
        var set = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "UNTIMED-01", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = lecturer.Id };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "Session Untimed", ExamDate = new(2026, 12, 16), Status = "in_progress" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = set.Id, StructureId = structure.Id, HandedOverBy = head.Id, HandedOverAt = nowUtc.AddHours(-1) };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Untimed", RoomLab = "Lab 1", StartTime = nowUtc.AddMinutes(-5), EndTime = nowUtc.AddMinutes(55), Status = ExamShiftWindow.InProgress, IsExamPublished = true, CheckInPhotoPolicy = CheckInPhotoPolicy.Disabled };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress };

        db.AddRange(
            officer, head, lecturer, student, semester, course, clo, qType, rubric,
            structure, section1, section2, slot1, slot2, q1, q2, set, session, sessionSet, candidate, shift, ticket,
            new ExamSetQuestion { ExamSetId = set.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
            new ExamSetQuestion { ExamSetId = set.Id, ExamQuestionId = q2.Id, StructureSlotId = slot2.Id, OrderIndex = 2 });
        await db.SaveChangesAsync();

        const string deviceId = "BYOD-M6-UNTIMED-01";
        var checkIn = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(student.Id, ticket.Id, "127.0.0.1", nowUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var sessionToken = checkIn.Value.ActiveSessionToken!;

        var startRes = await new StartExamTicketCommandHandler(db)
            .Handle(new StartExamTicketCommand(student.Id, ticket.Id, nowUtc, deviceId, sessionToken), default);
        startRes.IsSuccess.Should().BeTrue(startRes.Error);

        // Check-in did not pre-create TicketSlotState for untimed slots without audio cap
        (await db.TicketSlotStates.CountAsync(s => s.TicketId == ticket.Id)).Should().Be(0);

        var completeHandler = new CompleteTicketSlotCommandHandler(db, clock);

        // Slot in NOT_STARTED section 2 returns SLOT_NOT_STARTED (409), not 404
        var notStartedRes = await completeHandler.Handle(
            new CompleteTicketSlotCommand(student.Id, ticket.Id, slot2.Id, SlotCompletionReason.ManualNext, true, deviceId, sessionToken),
            default);
        notStartedRes.IsSuccess.Should().BeFalse();
        notStartedRes.Error.Should().Be(OfficialExamErrors.SlotNotStarted);

        // Slot in active Part-only section 1 (HasStrictSlotTimers = false) succeeds idempotently WITHOUT locking to COMPLETED
        var res = await completeHandler.Handle(
            new CompleteTicketSlotCommand(student.Id, ticket.Id, slot1.Id, SlotCompletionReason.ManualNext, true, deviceId, sessionToken),
            default);
        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value.CompletedSlot.Status.Should().Be(TicketSlotStatus.InProgress);
        res.Value.CompletedSlot.AllocatedSeconds.Should().BeNull();
        res.Value.CompletedSlot.MaxAudioPlays.Should().BeNull();

        (await db.TicketSlotStates.CountAsync(s => s.TicketId == ticket.Id)).Should().Be(0);

        // Idempotent replay succeeds without locking
        var replay = await completeHandler.Handle(
            new CompleteTicketSlotCommand(student.Id, ticket.Id, slot1.Id, SlotCompletionReason.ManualNext, true, deviceId, sessionToken),
            default);
        replay.IsSuccess.Should().BeTrue(replay.Error);
        replay.Value.CompletedSlot.Status.Should().Be(TicketSlotStatus.InProgress);

        // SLOT_TIMEOUT on untimed Part-only section is rejected with SLOT_NOT_TIMED_OUT
        var timeoutRes = await completeHandler.Handle(
            new CompleteTicketSlotCommand(student.Id, ticket.Id, slot1.Id, SlotCompletionReason.SlotTimeout, true, deviceId, sessionToken),
            default);
        timeoutRes.IsSuccess.Should().BeFalse();
        timeoutRes.Error.Should().Be(OfficialExamErrors.SlotNotTimedOut);

        // Existing untimed audio-tracked TicketSlotState remains IN_PROGRESS (never locked to COMPLETED)
        var secState1 = await db.TicketSectionStates.AsNoTracking().SingleAsync(s => s.TicketId == ticket.Id && s.SectionId == section1.Id);
        var audioTrackedSlot = new TicketSlotState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionStateId = secState1.Id,
            SlotId = slot1.Id,
            SlotOrderInSection = 1,
            Status = TicketSlotStatus.InProgress,
            AllocatedSeconds = null,
            StartedAt = nowUtc,
            AudioPlayCount = 1,
            MaxAudioPlays = 2
        };
        db.TicketSlotStates.Add(audioTrackedSlot);
        await db.SaveChangesAsync();

        var existingSlotRes = await completeHandler.Handle(
            new CompleteTicketSlotCommand(student.Id, ticket.Id, slot1.Id, SlotCompletionReason.ManualNext, true, deviceId, sessionToken),
            default);
        existingSlotRes.IsSuccess.Should().BeTrue(existingSlotRes.Error);
        existingSlotRes.Value.CompletedSlot.Status.Should().Be(TicketSlotStatus.InProgress);

        var persisted = await db.TicketSlotStates.AsNoTracking().SingleAsync(s => s.Id == audioTrackedSlot.Id);
        persisted.Status.Should().Be(TicketSlotStatus.InProgress);
        persisted.AudioPlayCount.Should().Be(1);
        TicketSlotClockHelper.ValidateSlotAcceptsAnswer(persisted, nowUtc).Should().BeNull();
    }

    [Fact(DisplayName = "M6-BE-02: ExamPreparationWorkflow.HandOver rejects mismatched StructureId even when OfficialExamSessionSets is empty")]
    public async Task HandOver_RejectsMismatchedStructureId_EvenWhenSessionSetsEmpty()
    {
        await using var db = CreateDb();
        var head = MakeUser(UserRole.DepartmentHead, "dh-ho");
        var lecturer = MakeUser(UserRole.Lecturer, "lec-ho");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Design", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "R",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C2", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        var v1 = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "V1", StructureKind = ExamStructureKind.Official, Version = 1, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 30, IsActive = false };
        var v2 = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "V2", StructureKind = ExamStructureKind.Official, Version = 2, ParentStructureId = v1.Id, TotalQuestions = 1, MediumCount = 1, DurationMinutes = 30, IsActive = true };
        var sec1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = v1.Id, OrderIndex = 1, Title = "P1", DurationMinutes = 30 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = v1.Id, SectionId = sec1.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m };
        var q = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q", Content = "Content", SampleAnswer = new string('A', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, IsPaperCopy = true, IsActive = true };
        var setV1 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = v1.Id, SetCode = "SET-V1", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = lecturer.Id };
        var sessionOnV2 = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = v2.Id,
            Title = "Session V2",
            ExamDate = new(2026, 12, 20),
            PreparationRequestedAt = DateTime.UtcNow,
            RequiredSetCount = 1,
            PreparationDeadline = DateTime.UtcNow.AddDays(5)
        };

        db.AddRange(head, lecturer, semester, course, clo, qType, rubric, v1, v2, sec1, slot1, q, setV1, sessionOnV2,
            new ExamSetQuestion { ExamSetId = setV1.Id, ExamQuestionId = q.Id, StructureSlotId = slot1.Id, OrderIndex = 1 });
        await db.SaveChangesAsync();

        (await db.OfficialExamSessionSets.CountAsync()).Should().Be(0);
        var res = await new ExamPreparationCommandHandler(db).Handle(
            new ExamPreparationCommand(sessionOnV2.Id, head.Id, head.Role, PreparationAction.HandOver, Delivery: new([setV1.Id])),
            default);
        res.IsSuccess.Should().BeFalse();
        res.Error.Should().StartWith("CONFLICT: MIXED_BLUEPRINT_SETS:");
    }

    [Fact(DisplayName = "M6-BE-03: BatchOpen/Open/Update ExamShift reject null/empty Proctor or Examiner and out-of-semester dates")]
    public async Task ShiftMutations_RejectNullEmptyStaff_AndOutOfSemesterDates()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-sm");
        var proctor = MakeUser(UserRole.Proctor, "pr-sm");
        var examiner = MakeUser(UserRole.Lecturer, "ex-sm");
        var semesterStart = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-5));
        var semesterEnd = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30));
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = semesterStart, EndDate = semesterEnd, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE SWD", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(5)), Status = "scheduled" };

        db.AddRange(officer, proctor, examiner, semester, course, session);
        await db.SaveChangesAsync();

        var batchHandler = new BatchOpenExamShiftsCommandHandler(db);
        var openHandler = new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator());
        var updateHandler = new UpdateExamShiftCommandHandler(db);

        var validStart = DateTime.UtcNow.AddDays(2);
        var validEnd = validStart.AddHours(2);

        // 1. BatchOpen rejects null/empty Proctor and Examiner
        (await batchHandler.Handle(new BatchOpenExamShiftsCommand(officer.Id, session.Id, "Ca", validStart, validEnd,
            [new BatchOpenExamShiftRoomDto { RoomLab = "L1", MaxSeats = 24, ProctorUserId = null, ExaminerUserId = examiner.Id }]), default))
            .Error.Should().StartWith("UNPROCESSABLE:");
        (await batchHandler.Handle(new BatchOpenExamShiftsCommand(officer.Id, session.Id, "Ca", validStart, validEnd,
            [new BatchOpenExamShiftRoomDto { RoomLab = "L1", MaxSeats = 24, ProctorUserId = proctor.Id, ExaminerUserId = null }]), default))
            .Error.Should().StartWith("UNPROCESSABLE:");
        (await batchHandler.Handle(new BatchOpenExamShiftsCommand(officer.Id, session.Id, "Ca", validStart, validEnd,
            [new BatchOpenExamShiftRoomDto { RoomLab = "L1", MaxSeats = 24, ProctorUserId = Guid.Empty, ExaminerUserId = examiner.Id }]), default))
            .Error.Should().StartWith("UNPROCESSABLE:");

        // 2. OpenExamShift rejects Guid.Empty Proctor or Examiner
        (await openHandler.Handle(new OpenExamShiftCommand(officer.Id, session.Id, "Ca", "L1", validStart, validEnd, Guid.Empty, examiner.Id), default))
            .IsSuccess.Should().BeFalse();
        (await openHandler.Handle(new OpenExamShiftCommand(officer.Id, session.Id, "Ca", "L1", validStart, validEnd, proctor.Id, Guid.Empty), default))
            .IsSuccess.Should().BeFalse();

        // 3. Out-of-semester dates (after Semester.EndDate) rejected by BatchOpen & OpenExamShift
        var outOfSemStart = semesterEnd.AddDays(2).ToDateTime(new TimeOnly(2, 0), DateTimeKind.Utc);
        var outOfSemEnd = outOfSemStart.AddHours(2);

        var batchOutOfSem = await batchHandler.Handle(new BatchOpenExamShiftsCommand(officer.Id, session.Id, "Ca Sau Kỳ", outOfSemStart, outOfSemEnd,
            [new BatchOpenExamShiftRoomDto { RoomLab = "L1", MaxSeats = 24, ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id }]), default);
        batchOutOfSem.IsSuccess.Should().BeFalse();
        batchOutOfSem.Error.Should().StartWith("UNPROCESSABLE:");

        var openOutOfSem = await openHandler.Handle(new OpenExamShiftCommand(officer.Id, session.Id, "Ca Sau Kỳ", "L1", outOfSemStart, outOfSemEnd, proctor.Id, examiner.Id), default);
        openOutOfSem.IsSuccess.Should().BeFalse();
        openOutOfSem.Error.Should().StartWith("UNPROCESSABLE:");

        // 4. Create valid shift, then UpdateExamShift rejects empty Proctor/Examiner and out-of-semester dates
        var created = await openHandler.Handle(new OpenExamShiftCommand(officer.Id, session.Id, "Ca Hợp Lệ", "L1", validStart, validEnd, proctor.Id, examiner.Id), default);
        created.IsSuccess.Should().BeTrue(created.Error);

        (await updateHandler.Handle(new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, created.Value.Id, "Ca", "L1", validStart, validEnd, Guid.Empty, examiner.Id), default))
            .IsSuccess.Should().BeFalse();
        (await updateHandler.Handle(new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, created.Value.Id, "Ca", "L1", validStart, validEnd, proctor.Id, Guid.Empty), default))
            .IsSuccess.Should().BeFalse();

        var updateOutOfSem = await updateHandler.Handle(
            new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, created.Value.Id, "Ca", "L1", outOfSemStart, outOfSemEnd, proctor.Id, examiner.Id),
            default);
        updateOutOfSem.IsSuccess.Should().BeFalse();
        updateOutOfSem.Error.Should().StartWith("UNPROCESSABLE:");
    }

    [Fact(DisplayName = "M6-BE-04: Custom CourseQuestionType.Code with ArchetypeCode AUDIO_PROMPT_ORAL / StimulusMultiOral / AiRoleplay masks ticket, validates item TTS, and validates presentation rules")]
    public async Task CustomQuestionTypeCodes_RespectArchetypeCode_InTicketMasking_Presentation_AndValidators()
    {
        // 1. KioskQuestionPresentation.ForTicket respects ArchetypeCode even with custom TypeCode
        const string rawJson = """
            {"transcript":"SECRET","presentation":{"version":1,"textFormat":"dialogue",
              "groups":[{"label":"Listening","count":2},{"label":"Integrated","count":1}],
              "studentRole":"Applicant","examinerRole":"HR","cues":["Discuss salary"],
              "scoringNotes":"SECRET"}}
            """;

        KioskQuestionPresentation.ForTicket(rawJson, "CUSTOM_AUDIO_PROMPT", QuestionArchetype.AudioPromptOral, 2).Should().BeNull();
        KioskQuestionPresentation.ForTicket(rawJson, "CUSTOM_CLOZE", QuestionArchetype.OralClozeReadAloud, 0).Should().BeNull();

        var multiTicket = KioskQuestionPresentation.ForTicket(rawJson, "CUSTOM_MULTI", QuestionArchetype.StimulusMultiOral, 3);
        multiTicket.Should().Contain("Listening").And.Contain("dialogue").And.NotContain("SECRET").And.NotContain("Applicant");

        var roleplayTicket = KioskQuestionPresentation.ForTicket(rawJson, "CUSTOM_RP", QuestionArchetype.AiRoleplay, 0);
        roleplayTicket.Should().Contain("Applicant").And.Contain("HR").And.Contain("Discuss salary").And.NotContain("SECRET");

        // 2. SlotPresentationRules.Validate accepts custom TypeCode when ArchetypeCode matches
        ItemGroupRule[] groups = [new("G1", "Listening", 2, 1m), new("G2", "Integrated", 1, 2m)];
        SlotPresentationRules.Validate("CUSTOM_MULTI", 3, 3, groups, null, QuestionArchetype.StimulusMultiOral).Should().BeNull();
        SlotPresentationRules.Validate("CUSTOM_RP", 0, 0, null, new RoleplayRules(1, 3), QuestionArchetype.AiRoleplay).Should().BeNull();
        SlotPresentationRules.Validate("CUSTOM_STD", 3, 3, groups, null, QuestionArchetype.OralStandard).Should().NotBeNull();

        // 3. GetMyWorkstationTicketQueryHandler & ExamPaperRules.Validate handle custom Code with ArchetypeCode == AUDIO_PROMPT_ORAL:
        //    ExamPaperRules requires per-item PromptTtsAudioKey (QUESTION_ITEM_AUDIO_REQUIRED) rather than parent AudioObjectKey,
        //    and GetMyWorkstationTicket masks title/content/promptText/authoringConfigJson while keeping item TTS URLs.
        await using var db = CreateDb();
        var nowUtc = DateTime.UtcNow;
        var head = MakeUser(UserRole.DepartmentHead, "dh-mask");
        var student = MakeUser(UserRole.Student, "sv-mask", "SE180902");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT503", Name = "English 5", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "CUSTOM_PART4C", Name = "Custom Audio Prompt", ArchetypeCode = QuestionArchetype.AudioPromptOral, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "R",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C2", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Mask BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 10, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 4", DurationMinutes = 10 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qt.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 10.00m, MinSubItems = 2, MaxSubItems = 2 };

        var key1 = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";
        var key2 = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";
        var q = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "SECRET TITLE MUST BE MASKED",
            Content = "SECRET CONTENT MUST BE MASKED",
            ImageUrl = "https://secret.example/img.png",
            ImageDescription = "SECRET IMG DESC",
            AuthoringConfigJson = rawJson,
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            IsPaperCopy = true,
            IsActive = true,
            Items =
            [
                new ExamQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "SECRET ITEM 1", InternalWeight = 0.5m, PromptTtsAudioKey = null },
                new ExamQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "SECRET ITEM 2", InternalWeight = 0.5m, PromptTtsAudioKey = key2 }
            ]
        };
        var qValid = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "SECRET TITLE MUST BE MASKED",
            Content = "SECRET CONTENT MUST BE MASKED",
            ImageUrl = "https://secret.example/img.png",
            ImageDescription = "SECRET IMG DESC",
            AuthoringConfigJson = rawJson,
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            IsPaperCopy = true,
            IsActive = true,
            Items =
            [
                new ExamQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "SECRET ITEM 1", InternalWeight = 0.5m, PromptTtsAudioKey = key1 },
                new ExamQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "SECRET ITEM 2", InternalWeight = 0.5m, PromptTtsAudioKey = key2 }
            ]
        };
        var set = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "MASK-01", Status = ExamSetStatus.Draft, IsActive = true, CreatedBy = head.Id };
        var esq = new ExamSetQuestion { ExamSet = set, ExamQuestion = q, StructureSlot = slot, OrderIndex = 1 };
        set.ExamSetQuestions.Add(esq);
        var setValid = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "MASK-02", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = head.Id };
        var esqValid = new ExamSetQuestion { ExamSet = setValid, ExamQuestion = qValid, StructureSlot = slot, OrderIndex = 1 };
        setValid.ExamSetQuestions.Add(esqValid);
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "Mask Session", ExamDate = DateOnly.FromDateTime(nowUtc), Status = "in_progress" };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = setValid.Id, StructureId = structure.Id, HandedOverBy = head.Id, HandedOverAt = nowUtc };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = head.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Mask", RoomLab = "L1", StartTime = nowUtc.AddMinutes(-5), EndTime = nowUtc.AddMinutes(55), Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        const string deviceId = "BYOD-MASK-DEVICE-0001";
        const string token = "mask-session-token-123456";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = deviceId,
            DeviceLockedAt = nowUtc.AddMinutes(-2),
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token),
            ExamStartedAt = nowUtc.AddMinutes(-2),
            ExamDeadlineUtc = nowUtc.AddMinutes(8)
        };

        db.AddRange(head, student, semester, course, qt, rubric, structure, section, slot, q, qValid, set, esq, setValid, esqValid, session, sessionSet, candidate, shift, ticket);
        await db.SaveChangesAsync();

        var missingItemTtsErr = await ExamPaperRules.Validate(db, set, default);
        missingItemTtsErr.Should().NotBeNull();
        missingItemTtsErr.Should().Contain("QUESTION_ITEM_AUDIO_REQUIRED");

        (await ExamPaperRules.Validate(db, setValid, default)).Should().BeNull();

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, TimeSpan ttl, CancellationToken _) =>
                new StoragePresignedDownloadResult($"https://r2.test/{key}", key, nowUtc.Add(ttl)));

        var ticketRes = await new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator(), storageMock.Object)
            .Handle(new GetMyWorkstationTicketQuery(student.Id, "127.0.0.1", nowUtc, deviceId, token), default);
        ticketRes.IsSuccess.Should().BeTrue(ticketRes.Error);

        var qDto = ticketRes.Value.Questions.Should().ContainSingle().Subject;
        qDto.QuestionTypeCode.Should().Be("CUSTOM_PART4C");
        qDto.ArchetypeCode.Should().Be(QuestionArchetype.AudioPromptOral);
        qDto.Title.Should().Be("Nghe và trả lời");
        qDto.Content.Should().BeEmpty();
        qDto.ImageUrl.Should().BeNull();
        qDto.ImageDescription.Should().BeNull();
        qDto.AuthoringConfigJson.Should().BeNull();
        qDto.Items.Should().HaveCount(2);
        qDto.Items.Should().OnlyContain(i => i.PromptText == string.Empty && !string.IsNullOrWhiteSpace(i.PromptTtsAudioKey) && !string.IsNullOrWhiteSpace(i.PromptTtsPresignedUrl));
    }

    [Fact(DisplayName = "M6-BE-05: GenerateOfficialExamFollowUp populates GradingMode & QuestionArchetype on AiGradingRequest (enabling OralClozeReadAloud echo guard skip)")]
    public async Task GenerateOfficialExamFollowUp_PopulatesGradingModeAndQuestionArchetype_OnAiGradingRequest()
    {
        await using var db = CreateDb();
        var nowUtc = DateTime.UtcNow;
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-fu6");
        var student = MakeUser(UserRole.Student, "sv-fu6", "SE180903");
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT303", Name = "English 3", SemesterId = semester.Id, IsActive = true };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Fluency", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }] };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 10, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 10 };
        var slot = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = section.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = qt.Id,
            Difficulty = QuestionDifficulty.Easy,
            MaxPoints = 10m,
            HasFollowUp = true,
            MaxFollowUpQuestions = 2,
            GradingMode = SlotGradingMode.AudioNativeRubric
        };
        var q = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qt.Id,
            RubricId = rubric.Id,
            Title = "Cloze Q1",
            Content = "Complete the passage: Technology is c_______ rapidly.",
            SampleAnswer = new string('s', 60),
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            IsPaperCopy = true
        };
        var set = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "CLOZE-01", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE ENT303", ExamDate = DateOnly.FromDateTime(nowUtc), CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = set.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = nowUtc.AddMinutes(-10) };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = nowUtc.AddMinutes(-10), EndTime = nowUtc.AddMinutes(50), Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        const string deviceId = "BYOD-CLOZE-FU-01";
        const string token = "cloze-fu-token-123456";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = deviceId,
            DeviceLockedAt = nowUtc.AddMinutes(-5),
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token)
        };
        var submission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = q.Id,
            TranscriptWhisper = "Technology is changing rapidly.",
            GradingStatus = "pending"
        };

        db.AddRange(officer, student, semester, course, qt, rubric, structure, section, slot, q, set, session, sessionSet, candidate, shift, ticket, submission,
            new ExamSetQuestion { ExamSetId = set.Id, ExamQuestionId = q.Id, StructureSlotId = slot.Id, OrderIndex = 1 });
        await db.SaveChangesAsync();

        AiGradingRequest? capturedRequest = null;
        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(x => x.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Callback<AiGradingRequest, CancellationToken>((req, _) => capturedRequest = req)
            .ReturnsAsync(new AiGradingResult { Score = 8m, FollowUpPrompt = "Why does technology change rapidly?" });

        var res = await new GenerateOfficialExamFollowUpCommandHandler(db, aiMock.Object)
            .Handle(new GenerateOfficialExamFollowUpCommand(student.Id, ticket.Id, submission.Id, deviceId, token), default);
        res.IsSuccess.Should().BeTrue(res.Error);

        capturedRequest.Should().NotBeNull();
        capturedRequest!.GradingMode.Should().Be(SlotGradingMode.AudioNativeRubric);
        capturedRequest.QuestionArchetype.Should().Be(QuestionArchetype.OralClozeReadAloud);
        CouncilPromptBuilder.ShouldSkipQuestionEchoGuard(new AiGradingRequest
        {
            GradingMode = capturedRequest.GradingMode,
            QuestionArchetype = capturedRequest.QuestionArchetype,
            IsFollowUp = false
        }).Should().BeTrue();
    }
}
