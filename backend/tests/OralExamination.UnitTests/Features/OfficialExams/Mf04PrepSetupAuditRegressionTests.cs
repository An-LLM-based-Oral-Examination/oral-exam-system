using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.ExamSetBank;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.OfficialExams.Queries.GetAvailableExamSetQuestions;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Mf04PrepSetupAuditRegressionTests
{
    private static OralExamDbContext CreateDb() => new(
        new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options);

    [Fact]
    public async Task GetAvailableExamSetQuestions_CustomAudioPromptOralType_FiltersByPerItemTtsAudioWithoutDemandingParentAudio()
    {
        await using var db = CreateDb();
        var head = new User { Email = "head-a1@fpt.edu.vn", FullName = "TBM A1", Role = UserRole.DepartmentHead, IsActive = true };
        var semester = new Semester
        {
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)),
            EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)),
            IsActive = true
        };
        var course = new Course { Code = "ENW492", Name = "Academic English", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { CourseId = course.Id, CloCode = "CLO1", Description = "Listening response", BloomLevel = "Apply", OrderIndex = 1, IsActive = true };
        var customAudioType = new CourseQuestionType
        {
            CourseId = course.Id,
            Code = "LISTEN_CUSTOM",
            Name = "Nghe hỏi đáp tùy biến",
            ArchetypeCode = QuestionArchetype.AudioPromptOral,
            IsActive = true,
            CreatedBy = head.Id
        };
        var rubric = new Rubric { CourseId = course.Id, Name = "Rubric Audio", TotalMaxScore = 10m, IsActive = true };
        var structure = new ExamStructure
        {
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "Blueprint Audio v1",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        var section = new ExamStructureSection { StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot = new ExamStructureSlot
        {
            SectionId = section.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = customAudioType.Id,
            CloId = clo.Id,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = "Apply",
            MaxPoints = 10m,
            MinSubItems = 2,
            MaxSubItems = 2,
            MaxAudioPlays = 2
        };

        var validPerItemQuestion = new ExamQuestion
        {
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = customAudioType.Id,
            RubricId = rubric.Id,
            Title = "Valid Custom Audio QA",
            Content = "Listen and answer each audio prompt.",
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = "Apply",
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.BankReady,
            AudioObjectKey = null,
            IsActive = true
        };
        var invalidMissingItemAudioQuestion = new ExamQuestion
        {
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = customAudioType.Id,
            RubricId = rubric.Id,
            Title = "Invalid Parent-Only Audio QA",
            Content = "Has parent audio only, missing item TTS keys.",
            SampleAnswer = new string('B', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = "Apply",
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.BankReady,
            AudioObjectKey = "questions/parent-only.mp3",
            IsActive = true
        };

        db.Users.Add(head);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseClos.Add(clo);
        db.CourseQuestionTypes.Add(customAudioType);
        db.Rubrics.Add(rubric);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        db.ExamQuestions.AddRange(validPerItemQuestion, invalidMissingItemAudioQuestion);
        db.ExamQuestionItems.AddRange(
            new ExamQuestionItem { ExamQuestionId = validPerItemQuestion.Id, OrderIndex = 1, PromptText = "Prompt 1", PromptTtsAudioKey = "tts/q1-i1.mp3", InternalWeight = 1m },
            new ExamQuestionItem { ExamQuestionId = validPerItemQuestion.Id, OrderIndex = 2, PromptText = "Prompt 2", PromptTtsAudioKey = "tts/q1-i2.mp3", InternalWeight = 1m },
            new ExamQuestionItem { ExamQuestionId = invalidMissingItemAudioQuestion.Id, OrderIndex = 1, PromptText = "Prompt 1", PromptTtsAudioKey = null, InternalWeight = 1m },
            new ExamQuestionItem { ExamQuestionId = invalidMissingItemAudioQuestion.Id, OrderIndex = 2, PromptText = "Prompt 2", PromptTtsAudioKey = "tts/q2-i2.mp3", InternalWeight = 1m });
        await db.SaveChangesAsync();

        var handler = new GetAvailableExamSetQuestionsQueryHandler(db);
        var result = await handler.Handle(
            new GetAvailableExamSetQuestionsQuery(structure.Id, head.Id, UserRole.DepartmentHead, SlotId: slot.Id),
            default);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value!.Items.Select(q => q.QuestionId).Should().Equal(validPerItemQuestion.Id);
    }

    [Fact]
    public async Task ActivateOfficialBlueprintVersion_BlocksReactivatingVersionWithInactiveQuestionTypeOrClo()
    {
        await using var db = CreateDb();
        var head = new User { Email = "head-a2@fpt.edu.vn", FullName = "TBM A2", Role = UserRole.DepartmentHead, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "SWP391", Name = "Capstone", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var qt = new CourseQuestionType { CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp chuẩn", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = false, CreatedBy = head.Id };
        var clo = new CourseClo { CourseId = course.Id, CloCode = "CLO2", Description = "Design", BloomLevel = "Apply", OrderIndex = 1, IsActive = true };
        var v1 = new ExamStructure { CourseId = course.Id, CreatedBy = head.Id, Name = "Blueprint v1", Version = 1, StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = false };
        var v2 = new ExamStructure { CourseId = course.Id, CreatedBy = head.Id, Name = "Blueprint v2", Version = 2, StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true, ParentStructureId = v1.Id };
        var v1Sec = new ExamStructureSection { StructureId = v1.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var v1Slot = new ExamStructureSlot
        {
            SectionId = v1Sec.Id,
            StructureId = v1.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = qt.Id,
            CloId = clo.Id,
            MaxPoints = 10m
        };

        db.Users.Add(head);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qt);
        db.CourseClos.Add(clo);
        db.ExamStructures.AddRange(v1, v2);
        db.ExamStructureSections.Add(v1Sec);
        db.ExamStructureSlots.Add(v1Slot);
        await db.SaveChangesAsync();

        var handler = new ActivateOfficialBlueprintVersionCommandHandler(db);

        var blockedType = await handler.Handle(new ActivateOfficialBlueprintVersionCommand(course.Id, v1.Id, head.Id, UserRole.DepartmentHead), default);
        blockedType.IsSuccess.Should().BeFalse();
        blockedType.Error.Should().StartWith("CONFLICT: BLUEPRINT_INACTIVE_QUESTION_TYPE:");

        qt.IsActive = true;
        clo.IsActive = false;
        await db.SaveChangesAsync();

        var blockedClo = await handler.Handle(new ActivateOfficialBlueprintVersionCommand(course.Id, v1.Id, head.Id, UserRole.DepartmentHead), default);
        blockedClo.IsSuccess.Should().BeFalse();
        blockedClo.Error.Should().StartWith("CONFLICT: BLUEPRINT_INACTIVE_CLO:");

        clo.IsActive = true;
        await db.SaveChangesAsync();

        var activated = await handler.Handle(new ActivateOfficialBlueprintVersionCommand(course.Id, v1.Id, head.Id, UserRole.DepartmentHead), default);
        activated.IsSuccess.Should().BeTrue(activated.Error);
        activated.Value!.Id.Should().Be(v1.Id);
    }

    [Fact]
    public async Task CreateCourseAuthoringAssignments_EnforcesSessionHandoverAndPinnedStructureGuards()
    {
        await using var db = CreateDb();
        var head = new User { Email = "head-a3@fpt.edu.vn", FullName = "TBM A3", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Email = "lec-a3@fpt.edu.vn", FullName = "GV A3", Role = UserRole.Lecturer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Code = "PRN231", Name = "API", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var v1 = new ExamStructure { CourseId = course.Id, CreatedBy = head.Id, Name = "BP v1", Version = 1, StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = false };
        var v2 = new ExamStructure { CourseId = course.Id, CreatedBy = head.Id, Name = "BP v2", Version = 2, StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true, ParentStructureId = v1.Id };
        var setV1 = new ExamSet { CourseId = course.Id, StructureId = v1.Id, SetCode = "SET-V1", Status = ExamSetStatus.Official, IsActive = true, CreatedBy = head.Id };
        var session = new OfficialExamSession
        {
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "FE PRN231",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(10)),
            Status = "scheduled",
            ExamStructureId = v1.Id,
            HandedOverAt = DateTime.UtcNow.AddMinutes(-10)
        };
        var handedSet = new OfficialExamSessionSet
        {
            SessionId = session.Id,
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamSetId = setV1.Id,
            StructureId = v1.Id,
            HandedOverBy = head.Id
        };

        db.Users.AddRange(head, lecturer);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseLecturers.Add(new CourseLecturer { CourseId = course.Id, LecturerUserId = lecturer.Id, SemesterId = semester.Id, IsActive = true });
        db.ExamStructures.AddRange(v1, v2);
        db.ExamSets.Add(setV1);
        db.OfficialExamSessions.Add(session);
        db.OfficialExamSessionSets.Add(handedSet);
        await db.SaveChangesAsync();

        var handler = new CreateCourseAuthoringAssignmentsCommandHandler(db);

        // 1. Session already handed over -> blocked even for matching structure v1
        var blockedHandedOver = await handler.Handle(new CreateCourseAuthoringAssignmentsCommand(
            course.Id,
            new CreateCourseAuthoringAssignmentsRequest
            {
                StructureId = v1.Id,
                SessionId = session.Id,
                Lecturers = [new ExamAuthorAllocation(lecturer.Id, 1)],
                Deadline = DateTime.UtcNow.AddDays(2)
            },
            head.Id,
            UserRole.DepartmentHead), default);
        blockedHandedOver.IsSuccess.Should().BeFalse();
        blockedHandedOver.Error.Should().StartWith("CONFLICT:");

        // Revoke handover
        session.HandedOverAt = null;
        handedSet.RevokedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();

        // 2. Different structure v2 while session is pinned to v1 -> blocked
        var blockedMismatch = await handler.Handle(new CreateCourseAuthoringAssignmentsCommand(
            course.Id,
            new CreateCourseAuthoringAssignmentsRequest
            {
                StructureId = v2.Id,
                SessionId = session.Id,
                Lecturers = [new ExamAuthorAllocation(lecturer.Id, 1)],
                Deadline = DateTime.UtcNow.AddDays(2)
            },
            head.Id,
            UserRole.DepartmentHead), default);
        blockedMismatch.IsSuccess.Should().BeFalse();
        blockedMismatch.Error.Should().StartWith("CONFLICT:");

        // 3. Matching pinned structure v1 (even though v2 is now course-active) -> allowed
        var allowedPinned = await handler.Handle(new CreateCourseAuthoringAssignmentsCommand(
            course.Id,
            new CreateCourseAuthoringAssignmentsRequest
            {
                StructureId = v1.Id,
                SessionId = session.Id,
                Lecturers = [new ExamAuthorAllocation(lecturer.Id, 1)],
                Deadline = DateTime.UtcNow.AddDays(2)
            },
            head.Id,
            UserRole.DepartmentHead), default);
        allowedPinned.IsSuccess.Should().BeTrue(allowedPinned.Error);
    }

    [Fact]
    public async Task SaveOfficialBlueprint_RejectsMaxAudioPlaysOnTextWritingAndOralReproduction()
    {
        await using var db = CreateDb();
        var head = new User { Email = "head-a4@fpt.edu.vn", FullName = "TBM A4", Role = UserRole.DepartmentHead, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "ENW492", Name = "Writing", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var writingType = new CourseQuestionType { CourseId = course.Id, Code = "WRITING", Name = "Viết luận", ArchetypeCode = QuestionArchetype.TextWriting, IsActive = true, CreatedBy = head.Id };
        var reproType = new CourseQuestionType { CourseId = course.Id, Code = "REPRO", Name = "Nói lại", ArchetypeCode = QuestionArchetype.OralReproduction, IsActive = true, CreatedBy = head.Id };

        db.Users.Add(head);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseQuestionTypes.AddRange(writingType, reproType);
        await db.SaveChangesAsync();

        var handler = new SaveOfficialBlueprintCommandHandler(db);

        var writingRes = await handler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "BP Writing",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 30,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = writingType.Id,
                                MaxPoints = 10m,
                                InputMode = ExamInputMode.VoiceOnly,
                                GradingMode = SlotGradingMode.TextRubric,
                                MaxAudioPlays = 2
                            }
                        ]
                    }
                ]
            },
            head.Id,
            UserRole.DepartmentHead), default);
        writingRes.IsSuccess.Should().BeFalse();
        writingRes.Error.Should().StartWith("UNPROCESSABLE: INVALID_MAX_AUDIO_PLAYS:");

        var reproRes = await handler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "BP Repro",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 30,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = writingType.Id,
                                MaxPoints = 5m,
                                InputMode = ExamInputMode.VoiceOnly,
                                GradingMode = SlotGradingMode.TextRubric
                            },
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 2,
                                QuestionTypeId = reproType.Id,
                                MaxPoints = 5m,
                                InputMode = ExamInputMode.VoiceOnly,
                                GradingMode = SlotGradingMode.CrossBlockCheck,
                                ContextSourceGlobalOrderIndex = 1,
                                MaxAudioPlays = 2
                            }
                        ]
                    }
                ]
            },
            head.Id,
            UserRole.DepartmentHead), default);
        reproRes.IsSuccess.Should().BeFalse();
        reproRes.Error.Should().StartWith("UNPROCESSABLE: INVALID_MAX_AUDIO_PLAYS:");
    }

    [Fact]
    public async Task DeleteExamShift_RespectsAllowPastStartIfUnopenedFlagForUnopenedDelayedShift()
    {
        await using var db = CreateDb();
        var officer = new User { Email = "eo-a5@fpt.edu.vn", FullName = "EO A5", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Email = "sv-a5@fpt.edu.vn", FullName = "SV A5", StudentCode = "SE185001", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-5)), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(60)), IsActive = true };
        var course = new Course { Code = "PRN231", Name = "API", SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "FE", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow), Status = "scheduled" };
        var shift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Delayed Unopened",
            RoomLab = "Lab 201",
            StartTime = DateTime.UtcNow.AddMinutes(-20),
            EndTime = DateTime.UtcNow.AddMinutes(40),
            MaxSeats = 24,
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

        db.Users.AddRange(officer, student);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(untouchedTicket);
        await db.SaveChangesAsync();

        var handler = new DeleteExamShiftCommandHandler(db);

        // Past-start / within 15m cutoff shifts cannot be hard-deleted (must cancel with mandatory audit reason instead)
        var blocked = await handler.Handle(
            new DeleteExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, RevokeUnusedTickets: true),
            default);
        blocked.IsSuccess.Should().BeFalse();
        blocked.Error.Should().Be(ShiftMutationErrors.AlreadyStarted);

        // Future shift > 15m away with RevokeUnusedTickets=true succeeds cleanly
        shift.StartTime = DateTime.UtcNow.AddHours(2);
        shift.EndTime = DateTime.UtcNow.AddHours(3);
        await db.SaveChangesAsync();

        var allowed = await handler.Handle(
            new DeleteExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, RevokeUnusedTickets: true),
            default);
        allowed.IsSuccess.Should().BeTrue(allowed.Error);
        (await db.RealExamSessionShifts.CountAsync()).Should().Be(0);
        (await db.StudentExamTickets.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task UpdateAndDeleteExamTicket_AllowDelayedUnopenedShiftBeforeEndTime_AndBlockAfterEndTime()
    {
        await using var db = CreateDb();
        var nowUtc = DateTime.UtcNow;
        var officer = new User { Email = "eo-a6@fpt.edu.vn", FullName = "EO A6", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student1 = new User { Email = "sv1-a6@fpt.edu.vn", FullName = "SV 1", StudentCode = "SE186001", Role = UserRole.Student, IsActive = true };
        var student2 = new User { Email = "sv2-a6@fpt.edu.vn", FullName = "SV 2", StudentCode = "SE186002", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = DateOnly.FromDateTime(nowUtc.AddDays(-5)), EndDate = DateOnly.FromDateTime(nowUtc.AddDays(60)), IsActive = true };
        var course = new Course { Code = "PRN231", Name = "API", SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "FE", ExamDate = DateOnly.FromDateTime(nowUtc), Status = "scheduled" };
        var preStartShift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "PreStart",
            RoomLab = "Lab 300",
            StartTime = nowUtc.AddMinutes(30),
            EndTime = nowUtc.AddMinutes(90),
            MaxSeats = 24,
            Status = "scheduled",
            IsExamPublished = false
        };
        var delayedShift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Delayed",
            RoomLab = "Lab 301",
            StartTime = nowUtc.AddMinutes(-15),
            EndTime = nowUtc.AddMinutes(45),
            MaxSeats = 24,
            Status = "scheduled",
            IsExamPublished = false
        };
        var endedShift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Ended",
            RoomLab = "Lab 302",
            StartTime = nowUtc.AddMinutes(-90),
            EndTime = nowUtc.AddMinutes(-5),
            MaxSeats = 24,
            Status = "scheduled",
            IsExamPublished = false
        };
        var ticketPreStart1 = new StudentExamTicket { ShiftId = preStartShift.Id, StudentId = student1.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var ticketPreStart2 = new StudentExamTicket { ShiftId = preStartShift.Id, StudentId = student2.Id, SeatNumber = 2, Status = ExamTicketStatus.Scheduled };
        var ticketDelayed1 = new StudentExamTicket { ShiftId = delayedShift.Id, StudentId = student1.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var ticketDelayed2 = new StudentExamTicket { ShiftId = delayedShift.Id, StudentId = student2.Id, SeatNumber = 2, Status = ExamTicketStatus.Scheduled };
        var ticketEnded = new StudentExamTicket { ShiftId = endedShift.Id, StudentId = student1.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        db.Users.AddRange(officer, student1, student2);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.AddRange(preStartShift, delayedShift, endedShift);
        db.StudentExamTickets.AddRange(ticketPreStart1, ticketPreStart2, ticketDelayed1, ticketDelayed2, ticketEnded);
        await db.SaveChangesAsync();

        var updateHandler = new UpdateExamTicketCommandHandler(db);
        var deleteHandler = new DeleteExamTicketCommandHandler(db);

        // Pre-start unopened shift (StartTime > now) -> allowed
        var reseatPreStartRes = await updateHandler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticketPreStart1.Id, preStartShift.Id, 5), default);
        reseatPreStartRes.IsSuccess.Should().BeTrue(reseatPreStartRes.Error);
        reseatPreStartRes.Value!.SeatNumber.Should().Be(5);

        var deletePreStartRes = await deleteHandler.Handle(new DeleteExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticketPreStart2.Id), default);
        deletePreStartRes.IsSuccess.Should().BeTrue(deletePreStartRes.Error);

        // Delayed unopened shift (StartTime <= now < EndTime) -> locked until rescheduled to future
        var reseatDelayedRes = await updateHandler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticketDelayed1.Id, delayedShift.Id, 5), default);
        reseatDelayedRes.IsSuccess.Should().BeFalse();
        reseatDelayedRes.Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");

        var deleteDelayedRes = await deleteHandler.Handle(new DeleteExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticketDelayed2.Id), default);
        deleteDelayedRes.IsSuccess.Should().BeFalse();
        deleteDelayedRes.Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");

        // Ended unopened shift (EndTime <= now) -> blocked
        var updateEndedRes = await updateHandler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticketEnded.Id, endedShift.Id, 3), default);
        updateEndedRes.IsSuccess.Should().BeFalse();
        updateEndedRes.Error.Should().StartWith("CONFLICT:");

        var deleteEndedRes = await deleteHandler.Handle(new DeleteExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticketEnded.Id), default);
        deleteEndedRes.IsSuccess.Should().BeFalse();
        deleteEndedRes.Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task ShiftCreationAndUpdate_RejectShiftShorterThanBlueprintDuration()
    {
        await using var db = CreateDb();
        var officer = new User { Email = "eo-a8@fpt.edu.vn", FullName = "EO A8", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Email = "proctor-a8@fpt.edu.vn", FullName = "Proctor A8", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Email = "examiner-a8@fpt.edu.vn", FullName = "Examiner A8", Role = UserRole.Lecturer, IsActive = true };
        var startDate = DateTime.UtcNow.AddDays(5);
        var semester = new Semester
        {
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-5)),
            EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)),
            IsActive = true
        };
        var course = new Course { Code = "SWP391", Name = "Capstone", SemesterId = semester.Id, IsActive = true };
        var blueprint = new ExamStructure
        {
            CourseId = course.Id,
            CreatedBy = examiner.Id,
            Name = "Official BP 60m",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            DurationMinutes = 60,
            IsActive = true
        };
        var session = new OfficialExamSession
        {
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "FE SWP391",
            ExamDate = DateOnly.FromDateTime(startDate),
            Status = "scheduled",
            ExamStructureId = blueprint.Id
        };

        db.Users.AddRange(officer, proctor, examiner);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.ExamStructures.Add(blueprint);
        db.OfficialExamSessions.Add(session);
        await db.SaveChangesAsync();

        var openHandler = new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator());
        var shortOpen = await openHandler.Handle(new OpenExamShiftCommand(
            officer.Id, session.Id, "Ca ngắn", "Lab 101", startDate, startDate.AddMinutes(30), proctor.Id, examiner.Id), default);
        shortOpen.IsSuccess.Should().BeFalse();
        shortOpen.Error.Should().StartWith("UNPROCESSABLE: SHIFT_DURATION_TOO_SHORT:");

        var batchHandler = new BatchOpenExamShiftsCommandHandler(db);
        var shortBatch = await batchHandler.Handle(new BatchOpenExamShiftsCommand(
            officer.Id,
            session.Id,
            "Ca 1",
            startDate,
            startDate.AddMinutes(30),
            [new BatchOpenExamShiftRoomDto { RoomLab = "Lab 101", MaxSeats = 24, ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id }]),
            default);
        shortBatch.IsSuccess.Should().BeFalse();
        shortBatch.Error.Should().StartWith("UNPROCESSABLE: SHIFT_DURATION_TOO_SHORT:");

        // P1-5: Ca 45 phút bị chặn khi Khung đề hiện hành là 60 phút (< blueprintMinutes)
        var shortBlueprintOpen = await openHandler.Handle(new OpenExamShiftCommand(
            officer.Id, session.Id, "Ca 45p", "Lab 101", startDate, startDate.AddMinutes(45), proctor.Id, examiner.Id), default);
        shortBlueprintOpen.IsSuccess.Should().BeFalse();
        shortBlueprintOpen.Error.Should().StartWith("UNPROCESSABLE: SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");

        var validOpen = await openHandler.Handle(new OpenExamShiftCommand(
            officer.Id, session.Id, "Ca 60p", "Lab 101", startDate, startDate.AddMinutes(60), proctor.Id, examiner.Id), default);
        validOpen.IsSuccess.Should().BeTrue(validOpen.Error);

        var updateHandler = new UpdateExamShiftCommandHandler(db);
        var shortUpdate = await updateHandler.Handle(new UpdateExamShiftCommand(
            officer.Id, UserRole.ExaminationOfficer, validOpen.Value!.Id, "Ca rút ngắn", "Lab 101", startDate, startDate.AddMinutes(40), proctor.Id, examiner.Id), default);
        shortUpdate.IsSuccess.Should().BeFalse();
        shortUpdate.Error.Should().StartWith("UNPROCESSABLE: SHIFT_DURATION_TOO_SHORT:");

        var shortBlueprintUpdate = await updateHandler.Handle(new UpdateExamShiftCommand(
            officer.Id, UserRole.ExaminationOfficer, validOpen.Value!.Id, "Ca ngắn hơn blueprint", "Lab 101", startDate, startDate.AddMinutes(50), proctor.Id, examiner.Id), default);
        shortBlueprintUpdate.IsSuccess.Should().BeFalse();
        shortBlueprintUpdate.Error.Should().StartWith("UNPROCESSABLE: SHIFT_DURATION_SHORTER_THAN_BLUEPRINT");
    }

    [Fact]
    public async Task AddSessionCandidates_AllowsInProgressSession_AndBlocksTerminalStatuses()
    {
        await using var db = CreateDb();
        var officer = new User { Email = "eo-a9@fpt.edu.vn", FullName = "EO A9", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Email = "sv-a9@fpt.edu.vn", FullName = "SV A9", StudentCode = "SE189001", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Code = "PRN231", Name = "API", SemesterId = semester.Id, IsActive = true };
        var inProgressSession = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "InProg", ExamDate = new(2026, 11, 1), Status = "in_progress" };
        var terminalStatuses = new[] { "concluded", "completed", "cancelled", "grading", "auditing" };
        var terminalSessions = terminalStatuses
            .Select(st => new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = $"Session-{st}", ExamDate = new(2026, 11, 1), Status = st })
            .ToList();

        db.Users.AddRange(officer, student);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(inProgressSession);
        db.OfficialExamSessions.AddRange(terminalSessions);
        await db.SaveChangesAsync();

        var handler = new AddSessionCandidatesCommandHandler(db);

        var ok = await handler.Handle(new AddSessionCandidatesCommand(officer.Id, inProgressSession.Id, [student.StudentCode!], null), default);
        ok.IsSuccess.Should().BeTrue(ok.Error);
        ok.Value!.AddedCount.Should().Be(1);

        foreach (var terminal in terminalSessions)
        {
            var blocked = await handler.Handle(new AddSessionCandidatesCommand(officer.Id, terminal.Id, [student.StudentCode!], null), default);
            blocked.IsSuccess.Should().BeFalse($"session status '{terminal.Status}' must reject adding candidates");
            blocked.Error.Should().StartWith("CONFLICT:");
        }
    }
}
