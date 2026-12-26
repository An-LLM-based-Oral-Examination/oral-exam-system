using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using API.Common;
using FluentAssertions;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.Commands.BatchCreateOfficialExamSessions;
using OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts;
using OralExamination.Application.Features.OfficialExams.Commands.CreateOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.DistributeShiftTickets;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.ImportExamRoster;
using OralExamination.Application.Features.OfficialExams.Commands.MarkAbsentTickets;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Commands.ReassignExamShiftStaff;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.KioskEnvironmentPolicy;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamEnrollmentEstimate;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamShiftStaff;
using OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class BackendHardeningWs1EoTests
{
    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc));
    }

    private static OralExamDbContext CreateDbContext() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"Ws1EoHardening_{Guid.NewGuid():N}")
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

    private static async Task<(User Officer, User Proctor, User Examiner, Semester Semester, Course Course, ExamStructure Structure, OfficialExamSession Session)>
        SeedCoreAsync(OralExamDbContext db, string tag, DateOnly? semesterStart = null, DateOnly? semesterEnd = null, DateOnly? examDate = null)
    {
        var officer = MakeUser(UserRole.ExaminationOfficer, $"eo-{tag}");
        var proctor = MakeUser(UserRole.Proctor, $"pr-{tag}");
        var examiner = MakeUser(UserRole.Lecturer, $"ex-{tag}");
        var start = semesterStart ?? new DateOnly(2027, 1, 1);
        var end = semesterEnd ?? new DateOnly(2027, 4, 30);
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = $"SP27-{tag}",
            Name = $"Spring 2027 {tag}",
            StartDate = start,
            EndDate = end,
            IsActive = true
        };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = $"SWP{tag}",
            Name = $"Course {tag}",
            Credits = 3,
            SemesterId = semester.Id,
            IsActive = true
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = officer.Id,
            Name = $"BP {tag}",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = structure.Id,
            Title = $"FE {tag}",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            ExamDate = examDate ?? new DateOnly(2027, 3, 15),
            Status = "scheduled",
            CreatedBy = officer.Id
        };

        db.Users.AddRange(officer, proctor, examiner);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.ExamStructures.Add(structure);
        db.OfficialExamSessions.Add(session);
        await db.SaveChangesAsync();

        return (officer, proctor, examiner, semester, course, structure, session);
    }

    private static async Task<OfficialExamSessionSet> SeedHandedOverSetAsync(
        OralExamDbContext db,
        OfficialExamSession session,
        Guid structureId,
        Guid handedOverBy,
        string setCode)
    {
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = session.CourseId,
            StructureId = structureId,
            SetCode = setCode,
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            SemesterId = session.SemesterId,
            CourseId = session.CourseId,
            ExamSetId = examSet.Id,
            StructureId = structureId,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = handedOverBy,
            HandedOverAt = DateTime.UtcNow
        };
        db.ExamSets.Add(examSet);
        db.OfficialExamSessionSets.Add(sessionSet);
        await db.SaveChangesAsync();
        return sessionSet;
    }

    [Fact]
    public void RulesAndErrors_MatchApprovedBlurPolicyAndHumanizedMessages()
    {
        OfficialExamRules.MaxAllowedWindowBlurs.Should().Be(3);
        OfficialExamRules.WindowBlurLockThreshold.Should().Be(4);
        OfficialExamErrors.ProctorInvalid.Should().Be("Người coi thi phải là Giám thị đang hoạt động.");
        PublishGradesErrors.ActorNotFound.Should().Be("Cán bộ Khảo thí không tồn tại trong hệ thống.");

        OfficialExamErrors.DeviceIdInvalid.Should().NotContain("X-Device-Id");
        OfficialExamErrors.TranscriptEditNotAllowedInVoiceOnlyMode.Should().NotContain("VoiceOnly");
        OfficialExamErrors.BatchSubmissionNotSupported.Should().Contain("BATCH_SUBMISSION_NOT_SUPPORTED").And.NotContain("finalizePerTurn");
        OfficialExamErrors.UnansweredQuestionsInSlot.Should().Contain("UNANSWERED_QUESTIONS_IN_SLOT").And.NotContain("confirmUnanswered");
        OfficialExamErrors.WritingNotAllowedForSlot.Should().Contain("WRITING_NOT_ALLOWED_FOR_SLOT").And.NotContain("TEXT_WRITING");
        OfficialExamErrors.QuestionItemRequired.Should().Contain("QUESTION_ITEM_REQUIRED").And.NotContain("questionItemId");
        OfficialExamErrors.QuestionItemInvalid.Should().Contain("QUESTION_ITEM_INVALID").And.NotContain("questionItemId");
        OfficialExamErrors.InvalidDraftVersion.Should().Contain("INVALID_DRAFT_VERSION").And.NotContain("draftVersion");
        OfficialExamErrors.BuildStaleDraftVersionError(2, 3).Should().Contain("[currentDraftVersion=3]");
    }

    [Fact]
    public async Task UpdateAndDeleteSession_WithOnlyEmptyCancelledShifts_SucceedsAndAuditsCount()
    {
        await using var db = CreateDbContext();
        var (officer, proctor, examiner, _, _, structure, session) = await SeedCoreAsync(db, "01");

        var cancelledShift1 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca hủy 1",
            RoomLab = "Lab 101",
            StartTime = DateTime.UtcNow.AddDays(2),
            EndTime = DateTime.UtcNow.AddDays(2).AddHours(2),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Cancelled
        };
        var cancelledShift2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca hủy 2",
            RoomLab = "Lab 102",
            StartTime = DateTime.UtcNow.AddDays(3),
            EndTime = DateTime.UtcNow.AddDays(3).AddHours(2),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = "CANCELLED"
        };
        db.RealExamSessionShifts.AddRange(cancelledShift1, cancelledShift2);
        await db.SaveChangesAsync();

        var updateHandler = new UpdateOfficialExamSessionCommandHandler(db);
        var updateRes = await updateHandler.Handle(
            new UpdateOfficialExamSessionCommand(
                officer.Id,
                UserRole.ExaminationOfficer,
                session.Id,
                structure.Id,
                "FE 01 Updated",
                new DateOnly(2027, 3, 20),
                ExamInputMode.VoiceWithTranscriptEdit,
                60),
            CancellationToken.None);

        updateRes.IsSuccess.Should().BeTrue(updateRes.Error);
        updateRes.Value.Title.Should().Be("FE 01 Updated");

        // Adding an anti-cheat log on a cancelled shift must still block session deletion
        var antiCheatLog = new ExamAntiCheatLog
        {
            Id = Guid.NewGuid(),
            ShiftId = cancelledShift1.Id,
            TicketId = Guid.NewGuid(),
            StudentId = Guid.NewGuid(),
            EventType = AntiCheatEventType.WindowBlur,
            Severity = AntiCheatSeverity.High
        };
        db.ExamAntiCheatLogs.Add(antiCheatLog);
        await db.SaveChangesAsync();

        var deleteHandler = new DeleteOfficialExamSessionCommandHandler(db);
        var blockedByLog = await deleteHandler.Handle(
            new DeleteOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, session.Id),
            CancellationToken.None);
        blockedByLog.IsSuccess.Should().BeFalse();
        blockedByLog.Error.Should().StartWith("CONFLICT:");

        db.ExamAntiCheatLogs.Remove(antiCheatLog);
        await db.SaveChangesAsync();

        var deleted = await deleteHandler.Handle(
            new DeleteOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, session.Id),
            CancellationToken.None);

        deleted.IsSuccess.Should().BeTrue(deleted.Error);
        (await db.OfficialExamSessions.AnyAsync(s => s.Id == session.Id)).Should().BeFalse();
        (await db.RealExamSessionShifts.AnyAsync(sh => sh.SessionId == session.Id)).Should().BeFalse();

        var deleteAudit = await db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.Action == "OFFICIAL_EXAM_SESSION_DELETED" && a.EntityId == session.Id);
        deleteAudit.OldValues.Should().Contain("\"deletedCancelledShiftCount\":2");
    }

    [Fact]
    public async Task UpdateSession_BlocksChangingOrClearingStructure_WhenPrepRequestedOrAssignmentsOrSetsExist()
    {
        await using var db = CreateDbContext();
        var (officer, _, examiner, _, course, structure1, session) = await SeedCoreAsync(db, "02");
        var structure2 = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = officer.Id,
            Name = "BP 02 Alt",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 2,
            DurationMinutes = 40,
            IsActive = true
        };
        db.ExamStructures.Add(structure2);
        await db.SaveChangesAsync();

        var handler = new UpdateOfficialExamSessionCommandHandler(db);

        // 1. PreparationRequestedAt blocks changing structure, but allows keeping same structure
        session.PreparationRequestedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();

        var changeAfterPrep = await handler.Handle(
            new UpdateOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, session.Id, structure2.Id, "Title A", new DateOnly(2027, 3, 15), null, 60),
            CancellationToken.None);
        changeAfterPrep.IsSuccess.Should().BeFalse();
        changeAfterPrep.Error.Should().StartWith("CONFLICT:");

        var keepSameAfterPrep = await handler.Handle(
            new UpdateOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, session.Id, structure1.Id, "Title Kept", new DateOnly(2027, 3, 16), null, 60),
            CancellationToken.None);
        keepSameAfterPrep.IsSuccess.Should().BeTrue(keepSameAfterPrep.Error);

        // 2. Authoring assignment blocks clearing structure to null
        session.PreparationRequestedAt = null;
        var assignment = new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SessionId = session.Id,
            StructureId = structure1.Id,
            LecturerId = examiner.Id,
            AssignedBy = officer.Id,
            SetCount = 1,
            Deadline = DateTime.UtcNow.AddDays(5)
        };
        db.ExamAuthoringAssignments.Add(assignment);
        await db.SaveChangesAsync();

        var clearWithAssignment = await handler.Handle(
            new UpdateOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, session.Id, null, "Title Clear", new DateOnly(2027, 3, 16), null, 60),
            CancellationToken.None);
        clearWithAssignment.IsSuccess.Should().BeFalse();
        clearWithAssignment.Error.Should().StartWith("CONFLICT:");

        // 3. Active OfficialExamSessionSet blocks changing structure
        db.ExamAuthoringAssignments.Remove(assignment);
        await db.SaveChangesAsync();
        await SeedHandedOverSetAsync(db, session, structure1.Id, officer.Id, "WS1-SET-02");

        var changeWithSet = await handler.Handle(
            new UpdateOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, session.Id, structure2.Id, "Title With Set", new DateOnly(2027, 3, 16), null, 60),
            CancellationToken.None);
        changeWithSet.IsSuccess.Should().BeFalse();
        changeWithSet.Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task CreateBatchAndUpdateSession_ValidateExamDateWithinSemesterDates()
    {
        await using var db = CreateDbContext();
        var (officer, _, _, semester, _, structure, session) = await SeedCoreAsync(
            db, "03", new DateOnly(2027, 1, 10), new DateOnly(2027, 4, 20), new DateOnly(2027, 3, 15));

        var course2 = new Course { Id = Guid.NewGuid(), Code = "PRN231-03", Name = "PRN231", SemesterId = semester.Id, IsActive = true };
        db.Courses.Add(course2);
        await db.SaveChangesAsync();

        var createHandler = new CreateOfficialExamSessionCommandHandler(db, new CreateOfficialExamSessionCommandValidator());
        var outOfRangeCreate = await createHandler.Handle(
            new CreateOfficialExamSessionCommand(
                officer.Id, course2.Id, null, "Out of Range", new DateOnly(2027, 5, 1),
                false, OfficialExamRules.DefaultFollowUpQuestions, ExamInputMode.VoiceWithTranscriptEdit, 60,
                OfficialExamAttemptType.FinalExam, semester.Id),
            CancellationToken.None);
        outOfRangeCreate.IsSuccess.Should().BeFalse();
        outOfRangeCreate.Error.Should().StartWith("UNPROCESSABLE:");

        var batchHandler = new BatchCreateOfficialExamSessionsCommandHandler(db);
        var outOfRangeBatch = await batchHandler.Handle(
            new BatchCreateOfficialExamSessionsCommand(
                officer.Id, semester.Id, new DateOnly(2026, 12, 31),
                ExamInputMode.VoiceWithTranscriptEdit, 60, false,
                [new BatchCreateOfficialExamSessionCourseItemDto { CourseId = course2.Id }]),
            CancellationToken.None);
        outOfRangeBatch.IsSuccess.Should().BeFalse();
        outOfRangeBatch.Error.Should().StartWith("UNPROCESSABLE:");

        var badModeBatch = await batchHandler.Handle(
            new BatchCreateOfficialExamSessionsCommand(
                officer.Id, semester.Id, new DateOnly(2027, 3, 1),
                "BadMode", 60, false,
                [new BatchCreateOfficialExamSessionCourseItemDto { CourseId = course2.Id }]),
            CancellationToken.None);
        badModeBatch.IsSuccess.Should().BeFalse();
        badModeBatch.Error.Should().NotContain("examInputMode").And.NotContain("VoiceOnly");

        var updateHandler = new UpdateOfficialExamSessionCommandHandler(db);
        var outOfRangeUpdate = await updateHandler.Handle(
            new UpdateOfficialExamSessionCommand(
                officer.Id, UserRole.ExaminationOfficer, session.Id, structure.Id,
                "Updated Out", new DateOnly(2027, 5, 2), ExamInputMode.VoiceWithTranscriptEdit, 60),
            CancellationToken.None);
        outOfRangeUpdate.IsSuccess.Should().BeFalse();
        outOfRangeUpdate.Error.Should().StartWith("UNPROCESSABLE:");
    }

    [Fact]
    public async Task ShiftCreateAndUpdate_RejectPastEndTime_AndIncrementPolicyVersion()
    {
        await using var db = CreateDbContext();
        var todayUtc = DateOnly.FromDateTime(DateTime.UtcNow);
        var (officer, proctor, examiner, _, _, _, session) = await SeedCoreAsync(
            db,
            "04",
            semesterStart: todayUtc.AddDays(-7),
            semesterEnd: todayUtc.AddMonths(3),
            examDate: todayUtc.AddDays(1));

        var openHandler = new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator());
        var pastOpen = await openHandler.Handle(
            new OpenExamShiftCommand(
                officer.Id, session.Id, "Past Shift", "Lab 1",
                DateTime.UtcNow.AddHours(-2), DateTime.UtcNow.AddMinutes(-10),
                proctor.Id, examiner.Id),
            CancellationToken.None);
        pastOpen.IsSuccess.Should().BeFalse();
        pastOpen.Error.Should().StartWith("BAD_REQUEST:");

        var batchHandler = new BatchOpenExamShiftsCommandHandler(db);
        var pastBatch = await batchHandler.Handle(
            new BatchOpenExamShiftsCommand(
                officer.Id, session.Id, "Past Batch",
                DateTime.UtcNow.AddHours(-2), DateTime.UtcNow.AddMinutes(-5),
                [new BatchOpenExamShiftRoomDto { RoomLab = "Lab 2", MaxSeats = 24, ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id }]),
            CancellationToken.None);
        pastBatch.IsSuccess.Should().BeFalse();
        pastBatch.Error.Should().StartWith("BAD_REQUEST:");

        var futureOpen = await openHandler.Handle(
            new OpenExamShiftCommand(
                officer.Id, session.Id, "Future Shift", "Lab 3",
                DateTime.UtcNow.AddHours(2), DateTime.UtcNow.AddHours(4),
                proctor.Id, examiner.Id),
            CancellationToken.None);
        futureOpen.IsSuccess.Should().BeTrue(futureOpen.Error);
        var shiftId = futureOpen.Value.Id;

        var updateHandler = new UpdateExamShiftCommandHandler(db);
        var pastUpdateEnd = await updateHandler.Handle(
            new UpdateExamShiftCommand(
                officer.Id, UserRole.ExaminationOfficer, shiftId,
                "Future Shift", "Lab 3",
                DateTime.UtcNow.AddHours(-2), DateTime.UtcNow.AddMinutes(-5),
                proctor.Id, examiner.Id),
            CancellationToken.None);
        pastUpdateEnd.IsSuccess.Should().BeFalse();

        var policyBump = await updateHandler.Handle(
            new UpdateExamShiftCommand(
                officer.Id, UserRole.ExaminationOfficer, shiftId,
                "Future Shift", "Lab 3",
                DateTime.UtcNow.AddHours(2), DateTime.UtcNow.AddHours(4),
                proctor.Id, examiner.Id,
                AllowMultipleDisplays: true),
            CancellationToken.None);
        policyBump.IsSuccess.Should().BeTrue(policyBump.Error);
        (await db.RealExamSessionShifts.SingleAsync(s => s.Id == shiftId)).PolicyVersion.Should().Be(2);

        // No policy change keeps PolicyVersion == 2
        var nameOnly = await updateHandler.Handle(
            new UpdateExamShiftCommand(
                officer.Id, UserRole.ExaminationOfficer, shiftId,
                "Future Shift Renamed", "Lab 3",
                DateTime.UtcNow.AddHours(2), DateTime.UtcNow.AddHours(4),
                proctor.Id, examiner.Id,
                AllowMultipleDisplays: true),
            CancellationToken.None);
        nameOnly.IsSuccess.Should().BeTrue(nameOnly.Error);
        (await db.RealExamSessionShifts.SingleAsync(s => s.Id == shiftId)).PolicyVersion.Should().Be(2);

        // Unopened shift whose StartTime has passed still allows KioskEnvironmentPolicy update & bumps PolicyVersion to 3
        var shiftEntity = await db.RealExamSessionShifts.SingleAsync(s => s.Id == shiftId);
        shiftEntity.StartTime = DateTime.UtcNow.AddMinutes(-10);
        shiftEntity.EndTime = DateTime.UtcNow.AddHours(2);
        await db.SaveChangesAsync();

        var policyHandler = new UpdateKioskEnvironmentPolicyCommandHandler(db);
        var envUpdated = await policyHandler.Handle(
            new UpdateKioskEnvironmentPolicyCommand(officer.Id, shiftId, AllowMultipleDisplays: false, IpAddress: "127.0.0.1"),
            CancellationToken.None);
        envUpdated.IsSuccess.Should().BeTrue(envUpdated.Error);
        envUpdated.Value.PolicyVersion.Should().Be(3);
    }

    [Fact]
    public async Task AutoAllocateAndEstimate_ExcludeAlreadyEndedScheduledShifts()
    {
        await using var db = CreateDbContext();
        var (officer, proctor, examiner, _, _, _, session) = await SeedCoreAsync(db, "05");
        var student = MakeUser(UserRole.Student, "sv-05", "SE190005");
        db.Users.Add(student);
        db.OfficialExamCandidates.Add(new OfficialExamCandidate
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            StudentId = student.Id,
            ImportedBy = officer.Id
        });

        var endedShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ended Scheduled",
            RoomLab = "Lab Old",
            MaxSeats = 24,
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddMinutes(-10),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Scheduled
        };
        var futureShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Future Scheduled",
            RoomLab = "Lab New",
            MaxSeats = 24,
            StartTime = DateTime.UtcNow.AddHours(1),
            EndTime = DateTime.UtcNow.AddHours(3),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Scheduled
        };
        db.RealExamSessionShifts.AddRange(endedShift, futureShift);
        await db.SaveChangesAsync();

        var estimate = await new GetOfficialExamEnrollmentEstimateQueryHandler(db).Handle(
            new GetOfficialExamEnrollmentEstimateQuery(officer.Id, session.Id), CancellationToken.None);
        estimate.IsSuccess.Should().BeTrue(estimate.Error);
        estimate.Value.CurrentAvailableSeats.Should().Be(24);

        var allocHandler = new AutoAllocateSessionStudentsCommandHandler(db);
        var explicitEnded = await allocHandler.Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, session.Id, ShiftIds: [endedShift.Id]), CancellationToken.None);
        explicitEnded.IsSuccess.Should().BeFalse();
        explicitEnded.Error.Should().StartWith("CONFLICT:");

        var autoAllocated = await allocHandler.Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, session.Id), CancellationToken.None);
        autoAllocated.IsSuccess.Should().BeTrue(autoAllocated.Error);
        (await db.StudentExamTickets.SingleAsync()).ShiftId.Should().Be(futureShift.Id);
    }

    [Fact]
    public async Task AssignTicketAndImportRoster_BlockAfterPublishOrEndedOrConcludedSession()
    {
        await using var db = CreateDbContext();
        var (officer, proctor, examiner, _, _, structure, session) = await SeedCoreAsync(db, "06");
        await SeedHandedOverSetAsync(db, session, structure.Id, officer.Id, "WS1-SET-06");
        var student = MakeUser(UserRole.Student, "sv-06", "SE190006");
        db.Users.Add(student);

        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Published Shift",
            RoomLab = "Lab 06",
            MaxSeats = 24,
            StartTime = DateTime.UtcNow.AddHours(1),
            EndTime = DateTime.UtcNow.AddHours(3),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = true,
            PublishedAt = DateTime.UtcNow
        };
        db.RealExamSessionShifts.Add(shift);
        await db.SaveChangesAsync();

        var assignHandler = new AssignExamTicketCommandHandler(db, new AssignExamTicketCommandValidator());
        var assignPublished = await assignHandler.Handle(
            new AssignExamTicketCommand(officer.Id, shift.Id, student.Id, 1, null), CancellationToken.None);
        assignPublished.IsSuccess.Should().BeFalse();
        assignPublished.Error.Should().StartWith("CONFLICT:");

        var previewHandler = new PreviewExamRosterImportQueryHandler(db);
        var importPublished = await previewHandler.Handle(
            new PreviewExamRosterImportQuery(officer.Id, shift.Id, [new BulkExamTicketImportRow(2, "SE190006", 1, string.Empty)]),
            CancellationToken.None);
        importPublished.IsSuccess.Should().BeFalse();
        importPublished.Error.Should().StartWith("CONFLICT:");

        shift.IsExamPublished = false;
        shift.PublishedAt = null;
        session.Status = "concluded";
        await db.SaveChangesAsync();

        var importConcluded = await previewHandler.Handle(
            new PreviewExamRosterImportQuery(officer.Id, shift.Id, [new BulkExamTicketImportRow(2, "SE190006", 1, string.Empty)]),
            CancellationToken.None);
        importConcluded.IsSuccess.Should().BeFalse();
        importConcluded.Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task UpdateAndDeleteTicket_EnforceProtectedActivityAndConcludedSession()
    {
        await using var db = CreateDbContext();
        var (officer, proctor, examiner, _, _, _, session) = await SeedCoreAsync(db, "07");
        var student = MakeUser(UserRole.Student, "sv-07", "SE190007");
        db.Users.Add(student);

        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ticket Guard Shift",
            RoomLab = "Lab 07",
            MaxSeats = 24,
            StartTime = DateTime.UtcNow.AddHours(2),
            EndTime = DateTime.UtcNow.AddHours(4),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Scheduled
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled,
            CheckInPhotoObjectKey = "checkin-photos/ticket-07.jpg"
        };
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        var updateRes = await new UpdateExamTicketCommandHandler(db).Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, shift.Id, 2),
            CancellationToken.None);
        updateRes.IsSuccess.Should().BeFalse();
        updateRes.Error.Should().StartWith("CONFLICT:");

        var deleteRes = await new DeleteExamTicketCommandHandler(db).Handle(
            new DeleteExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id),
            CancellationToken.None);
        deleteRes.IsSuccess.Should().BeFalse();
        deleteRes.Error.Should().StartWith("CONFLICT:");

        ticket.CheckInPhotoObjectKey = null;
        session.Status = "concluded";
        await db.SaveChangesAsync();

        var deleteConcluded = await new DeleteExamTicketCommandHandler(db).Handle(
            new DeleteExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id),
            CancellationToken.None);
        deleteConcluded.IsSuccess.Should().BeFalse();
        deleteConcluded.Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task DistributeAndPublishShift_EnforceScheduledTicketsSessionStatusAndActiveStaff()
    {
        await using var db = CreateDbContext();
        var (officer, proctor, examiner, _, _, structure, session) = await SeedCoreAsync(db, "08");
        await SeedHandedOverSetAsync(db, session, structure.Id, officer.Id, "WS1-SET-08A");
        await SeedHandedOverSetAsync(db, session, structure.Id, officer.Id, "WS1-SET-08B");
        var sv1 = MakeUser(UserRole.Student, "sv-08a", "SE190008");
        var sv2 = MakeUser(UserRole.Student, "sv-08b", "SE190009");
        db.Users.AddRange(sv1, sv2);

        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Distribute & Publish",
            RoomLab = "Lab 08",
            MaxSeats = 24,
            StartTime = DateTime.UtcNow.AddMinutes(10),
            EndTime = DateTime.UtcNow.AddHours(2),
            ProctorUserId = null,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Scheduled
        };
        var scheduledTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = sv1.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled
        };
        var auditedTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = sv2.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Audited
        };
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.AddRange(scheduledTicket, auditedTicket);
        await db.SaveChangesAsync();

        // Distribute only assigns SCHEDULED tickets
        var distRes = await new DistributeShiftTicketsCommandHandler(db).Handle(
            new DistributeShiftTicketsCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, AllowRandomShuffle: false),
            CancellationToken.None);
        distRes.IsSuccess.Should().BeTrue(distRes.Error);
        distRes.Value.TotalDistributed.Should().Be(1);
        (await db.StudentExamTickets.SingleAsync(t => t.Id == scheduledTicket.Id)).SessionSetId.Should().NotBeNull();
        (await db.StudentExamTickets.SingleAsync(t => t.Id == auditedTicket.Id)).SessionSetId.Should().BeNull();

        // Remove non-scheduled ticket to test PublishExamShift staff & session guards
        db.StudentExamTickets.Remove(auditedTicket);
        await db.SaveChangesAsync();

        var publishHandler = new PublishExamShiftCommandHandler(db);
        var missingProctor = await publishHandler.Handle(
            new PublishExamShiftCommand(shift.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        missingProctor.IsSuccess.Should().BeFalse();
        missingProctor.Error.Should().StartWith("CONFLICT:");

        shift.ProctorUserId = proctor.Id;
        session.Status = "concluded";
        await db.SaveChangesAsync();

        var concludedPublish = await publishHandler.Handle(
            new PublishExamShiftCommand(shift.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        concludedPublish.IsSuccess.Should().BeFalse();
        concludedPublish.Error.Should().StartWith("CONFLICT:");

        session.Status = "scheduled";
        await db.SaveChangesAsync();

        var validPublish = await publishHandler.Handle(
            new PublishExamShiftCommand(shift.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        validPublish.IsSuccess.Should().BeTrue(validPublish.Error);
    }

    [Fact]
    public async Task UpdateShiftStatus_Enforces30MinLeadTime_ActiveStaff_AndResetsPublishedOnCancel()
    {
        await using var db = CreateDbContext();
        var (officer, proctor, examiner, _, _, structure, session) = await SeedCoreAsync(db, "09");
        var sessionSet = await SeedHandedOverSetAsync(db, session, structure.Id, officer.Id, "WS1-SET-09");
        var student = MakeUser(UserRole.Student, "sv-09", "SE190010");
        db.Users.Add(student);

        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Early Start Guard",
            RoomLab = "Lab 09",
            MaxSeats = 24,
            StartTime = DateTime.UtcNow.AddMinutes(45),
            EndTime = DateTime.UtcNow.AddHours(2),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = true,
            PublishedAt = DateTime.UtcNow
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled
        };
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        var handler = new UpdateExamShiftStatusCommandHandler(db);

        // 45 minutes early -> blocked by 30-min lead time
        var tooEarly = await handler.Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, ExamShiftWindow.InProgress),
            CancellationToken.None);
        tooEarly.IsSuccess.Should().BeFalse();
        tooEarly.Error.Should().Be("CONFLICT: Chỉ có thể bắt đầu ca thi trước giờ dự kiến tối đa 30 phút.");

        // Move within 20 minutes, deactivate proctor -> blocked
        shift.StartTime = DateTime.UtcNow.AddMinutes(20);
        proctor.IsActive = false;
        await db.SaveChangesAsync();

        var inactiveProctor = await handler.Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, ExamShiftWindow.InProgress),
            CancellationToken.None);
        inactiveProctor.IsSuccess.Should().BeFalse();
        inactiveProctor.Error.Should().StartWith("CONFLICT:");

        // Cancelling resets IsExamPublished and PublishedAt
        var cancelled = await handler.Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, ExamShiftWindow.Cancelled, "Hủy ca do sự cố phòng thi"),
            CancellationToken.None);
        cancelled.IsSuccess.Should().BeTrue(cancelled.Error);
        shift.IsExamPublished.Should().BeFalse();
        shift.PublishedAt.Should().BeNull();
    }

    [Fact]
    public async Task MarkAbsentFinalizePublishAndOverview_RespectTwoMinuteSubmissionGracePeriod_AndConcludeSession()
    {
        await using var db = CreateDbContext();
        var (officer, proctor, examiner, _, _, _, session) = await SeedCoreAsync(db, "10");
        session.Status = "in_progress";
        var sv1 = MakeUser(UserRole.Student, "sv-10a", "SE190011");
        var sv2 = MakeUser(UserRole.Student, "sv-10b", "SE190012");
        db.Users.AddRange(sv1, sv2);

        var shiftEndUtc = new DateTime(2027, 3, 15, 10, 0, 0, DateTimeKind.Utc);
        var shift1 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Shift 1",
            RoomLab = "Lab 10A",
            MaxSeats = 24,
            StartTime = shiftEndUtc.AddHours(-1),
            EndTime = shiftEndUtc,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };
        var shift2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Shift 2",
            RoomLab = "Lab 10B",
            MaxSeats = 24,
            StartTime = shiftEndUtc.AddHours(-1),
            EndTime = shiftEndUtc,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Completed,
            IsExamPublished = true,
            GradingFinalizedAt = shiftEndUtc
        };
        var cancelledShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Shift Cancelled",
            RoomLab = "Lab 10C",
            MaxSeats = 24,
            StartTime = shiftEndUtc.AddHours(-1),
            EndTime = shiftEndUtc,
            Status = ExamShiftWindow.Cancelled
        };
        var absentTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift1.Id,
            StudentId = sv1.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled
        };
        var lockedTicketShift2 = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift2.Id,
            StudentId = sv2.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Locked,
            IsLocked = true,
            Submissions =
            {
                new ExamQuestionSubmission
                {
                    Id = Guid.NewGuid(),
                    ExamQuestionId = Guid.NewGuid(),
                    AiScore = 8.0m,
                    FinalScore = 8.0m,
                    GradingStatus = "ai_graded",
                    SubmittedAt = shiftEndUtc.AddMinutes(-10)
                }
            }
        };
        db.RealExamSessionShifts.AddRange(shift1, shift2, cancelledShift);
        db.StudentExamTickets.AddRange(absentTicket, lockedTicketShift2);
        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = officer.Id,
            Action = "KIOSK_EMERGENCY_EXIT_CHALLENGE_ISSUED",
            EntityName = "student_exam_tickets",
            EntityId = absentTicket.Id,
            NewValues = "{\"reason\":\"Kiosk crash\"}",
            CreatedAt = shiftEndUtc.AddMinutes(-5)
        });
        await db.SaveChangesAsync();

        // Inside 2-minute grace window (EndTime + 1 min) -> MUST treat shift1 as not ended yet
        var insideGraceClock = new FixedTimeProvider(shiftEndUtc.AddMinutes(1));
        (await new MarkAbsentTicketsCommandHandler(db, insideGraceClock).Handle(
            new MarkAbsentTicketsCommand(examiner.Id, shift1.Id), CancellationToken.None))
            .IsSuccess.Should().BeFalse();
        (await new FinalizeShiftGradingCommandHandler(db, insideGraceClock).Handle(
            new FinalizeShiftGradingCommand(examiner.Id, shift1.Id), CancellationToken.None))
            .IsSuccess.Should().BeFalse();
        var insideGracePublish = await new PublishGradesCommandHandler(db, clock: insideGraceClock).Handle(
            new PublishGradesCommand(shift1.Id, officer.Id), CancellationToken.None);
        insideGracePublish.IsSuccess.Should().BeFalse();
        insideGracePublish.Error.Should().Be(PublishGradesErrors.ShiftNotEnded);

        var overviewDuringGrace = await new GetShiftOverviewQueryHandler(db, insideGraceClock).Handle(
            new GetShiftOverviewQuery(shift1.Id, proctor.Id, UserRole.Proctor), CancellationToken.None);
        overviewDuringGrace.IsSuccess.Should().BeTrue(overviewDuringGrace.Error);
        overviewDuringGrace.Value.Summary.CanMarkAbsent.Should().BeFalse();
        overviewDuringGrace.Value.RecentAuditLogs
            .Single(l => l.Action == "KIOSK_EMERGENCY_EXIT_CHALLENGE_ISSUED")
            .NewValues.Should().NotBeNull();

        // After 2-minute grace window (EndTime + 2 min) -> MarkAbsent -> Finalize -> Publish shift1
        var afterGraceClock = new FixedTimeProvider(shiftEndUtc.AddMinutes(2));
        (await new MarkAbsentTicketsCommandHandler(db, afterGraceClock).Handle(
            new MarkAbsentTicketsCommand(examiner.Id, shift1.Id), CancellationToken.None))
            .IsSuccess.Should().BeTrue();
        (await new FinalizeShiftGradingCommandHandler(db, afterGraceClock).Handle(
            new FinalizeShiftGradingCommand(examiner.Id, shift1.Id), CancellationToken.None))
            .IsSuccess.Should().BeTrue();

        var pub1 = await new PublishGradesCommandHandler(db, clock: afterGraceClock).Handle(
            new PublishGradesCommand(shift1.Id, officer.Id), CancellationToken.None);
        pub1.IsSuccess.Should().BeTrue(pub1.Error);
        // shift2 is not published yet -> session must remain in_progress
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == session.Id)).Status.Should().Be("in_progress");

        // Publish shift2 -> all non-cancelled shifts are published (cancelledShift ignored) -> session becomes concluded!
        var pub2 = await new PublishGradesCommandHandler(db, clock: afterGraceClock).Handle(
            new PublishGradesCommand(shift2.Id, officer.Id), CancellationToken.None);
        pub2.IsSuccess.Should().BeTrue(pub2.Error);
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == session.Id)).Status.Should().Be("concluded");
    }

    [Fact]
    public async Task ReassignStaff_OnCompletedShift_PreservesHistoricalProctor_AndAllowsExaminerOnly()
    {
        await using var db = CreateDbContext();
        var (officer, proctor, examiner, _, _, _, session) = await SeedCoreAsync(db, "11");
        var altProctor = MakeUser(UserRole.Proctor, "pr-11b");
        var altExaminer = MakeUser(UserRole.Lecturer, "ex-11b");
        db.Users.AddRange(altProctor, altExaminer);

        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Completed Shift",
            RoomLab = "Lab 11",
            MaxSeats = 24,
            StartTime = DateTime.UtcNow.AddHours(-3),
            EndTime = DateTime.UtcNow.AddHours(-1),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Completed
        };
        db.RealExamSessionShifts.Add(shift);
        await db.SaveChangesAsync();

        var handler = new ReassignExamShiftStaffCommandHandler(db);

        // Attempting to change proctor on completed shift -> CONFLICT
        var changeProctor = await handler.Handle(
            new ReassignExamShiftStaffCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, altProctor.Id, altExaminer.Id),
            CancellationToken.None);
        changeProctor.IsSuccess.Should().BeFalse();
        changeProctor.Error.Should().StartWith("CONFLICT:");
        shift.ProctorUserId.Should().Be(proctor.Id);

        // Omitting ProctorUserId (Guid.Empty) and updating ExaminerUserId -> succeeds & keeps historical ProctorUserId
        var examinerOnly = await handler.Handle(
            new ReassignExamShiftStaffCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, Guid.Empty, altExaminer.Id, "Đổi giám khảo hậu kiểm"),
            CancellationToken.None);
        examinerOnly.IsSuccess.Should().BeTrue(examinerOnly.Error);
        examinerOnly.Value.ProctorUserId.Should().Be(proctor.Id);
        examinerOnly.Value.ExaminerUserId.Should().Be(altExaminer.Id);
        shift.ProctorUserId.Should().Be(proctor.Id);
        shift.ExaminerUserId.Should().Be(altExaminer.Id);
    }

    [Fact]
    public async Task GetShiftStaff_FiltersDisabledAndWrongSemesterCourseOfferings()
    {
        await using var db = CreateDbContext();
        var (officer, _, enabledLecturer, semesterA, course, _, _) = await SeedCoreAsync(db, "12");
        var semesterB = new Semester { Id = Guid.NewGuid(), Code = "SU27-12", Name = "Summer 2027", StartDate = new(2027, 5, 1), EndDate = new(2027, 8, 31), IsActive = true };
        var disabledOfferingLecturer = MakeUser(UserRole.Lecturer, "ex-12-disabled");
        var otherSemesterLecturer = MakeUser(UserRole.Lecturer, "ex-12-othersem");
        var enabledOffering = new CourseOffering { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semesterA.Id, IsEnabled = true };
        var disabledOffering = new CourseOffering { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semesterA.Id, IsEnabled = false };
        var otherSemOffering = new CourseOffering { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semesterB.Id, IsEnabled = true };

        db.Semesters.Add(semesterB);
        db.Users.AddRange(disabledOfferingLecturer, otherSemesterLecturer);
        db.CourseOfferings.AddRange(enabledOffering, disabledOffering, otherSemOffering);
        db.CourseLecturers.AddRange(
            new CourseLecturer { CourseId = course.Id, CourseOfferingId = enabledOffering.Id, LecturerUserId = enabledLecturer.Id, AssignedByUserId = officer.Id, SemesterId = semesterA.Id, IsActive = true },
            new CourseLecturer { CourseId = course.Id, CourseOfferingId = disabledOffering.Id, LecturerUserId = disabledOfferingLecturer.Id, AssignedByUserId = officer.Id, SemesterId = semesterA.Id, IsActive = true },
            new CourseLecturer { CourseId = course.Id, CourseOfferingId = otherSemOffering.Id, LecturerUserId = otherSemesterLecturer.Id, AssignedByUserId = officer.Id, SemesterId = null, IsActive = true });
        await db.SaveChangesAsync();

        var result = await new GetOfficialExamShiftStaffQueryHandler(db).Handle(
            new GetOfficialExamShiftStaffQuery(officer.Id, course.Id, semesterA.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        var courseAssignedIds = result.Value.Examiners.Where(e => e.IsCourseAssigned).Select(e => e.UserId).ToList();
        courseAssignedIds.Should().ContainSingle().Which.Should().Be(enabledLecturer.Id);
    }

    [Theory]
    [InlineData("CONFLICT: Ca thi đã tồn tại.", 409, "Ca thi đã tồn tại.")]
    [InlineData("FORBIDDEN: Bạn không có quyền.", 403, "Bạn không có quyền.")]
    [InlineData("LOCKED: Vé thi đã bị khóa.", 403, "Vé thi đã bị khóa.")]
    [InlineData("NOT_FOUND: Không tìm thấy ca thi.", 404, "Không tìm thấy ca thi.")]
    [InlineData("UNPROCESSABLE: Không đủ dữ liệu.", 422, "Không đủ dữ liệu.")]
    [InlineData("VALIDATION: Tham số không hợp lệ.", 400, "Tham số không hợp lệ.")]
    [InlineData("BAD_REQUEST: Yêu cầu sai định dạng.", 400, "Yêu cầu sai định dạng.")]
    public void ShiftMutationProblem_StripsLeadingInternalPrefix_AndPreservesStatusCode(
        string rawError,
        int expectedStatusCode,
        string expectedDetail)
    {
        var result = ShiftMutationProblem.Create(rawError);

        result.StatusCode.Should().Be(expectedStatusCode);
        var problem = result.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Status.Should().Be(expectedStatusCode);
        problem.Detail.Should().Be(expectedDetail);
        problem.Title.Should().Be(expectedDetail);
        if (expectedStatusCode == 422)
        {
            problem.Extensions["code"].Should().Be("SHIFT_UNPROCESSABLE");
        }
    }

    [Fact(DisplayName = "WS1-RT: UpdateExamShiftStatus chặn mở ca trên kỳ thi concluded/cancelled, DistributeShiftTickets chặn ca đã publish và PublishGrades không conclude khi còn thí sinh chưa xếp phòng")]
    public async Task RedTeamPanelA_SessionStatusGuard_DistributePublishedGuard_AndUnallocatedCandidateConcludeGuard()
    {
        await using var db = CreateDbContext();
        var (officer, proctor, examiner, _, _, structure, session) = await SeedCoreAsync(db, "rt1");
        var set1 = await SeedHandedOverSetAsync(db, session, structure.Id, officer.Id, "WS1-RT-SET-1");
        var sv1 = MakeUser(UserRole.Student, "sv-rt1", "SE199001");
        var sv2 = MakeUser(UserRole.Student, "sv-rt2", "SE199002");
        db.Users.AddRange(sv1, sv2);

        var now = DateTime.UtcNow;
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca RT1",
            RoomLab = "Lab RT1",
            MaxSeats = 24,
            StartTime = now.AddMinutes(5),
            EndTime = now.AddHours(2),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = true,
            PublishedAt = now
        };
        var ticket1 = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = sv1.Id,
            SessionSetId = set1.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled
        };
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket1);
        db.OfficialExamCandidates.AddRange(
            new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv1.Id, ImportedBy = officer.Id },
            new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv2.Id, ImportedBy = officer.Id });
        await db.SaveChangesAsync();

        // 1. DistributeShiftTickets trên ca đã IsExamPublished = true -> CONFLICT
        var distPublished = await new DistributeShiftTicketsCommandHandler(db).Handle(
            new DistributeShiftTicketsCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, AllowRandomShuffle: false),
            CancellationToken.None);
        distPublished.IsSuccess.Should().BeFalse();
        distPublished.Error.Should().StartWith("CONFLICT:");

        // 2. UpdateExamShiftStatus mở ca (scheduled -> in_progress) trên kỳ thi đã concluded -> CONFLICT
        session.Status = "concluded";
        await db.SaveChangesAsync();
        var startConcluded = await new UpdateExamShiftStatusCommandHandler(db).Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, ExamShiftWindow.InProgress),
            CancellationToken.None);
        startConcluded.IsSuccess.Should().BeFalse();
        startConcluded.Error.Should().StartWith("CONFLICT:");

        // 3. PublishGrades KHÔNG conclude session khi vẫn còn sv2 trong OfficialExamCandidates chưa được xếp vé
        session.Status = "in_progress";
        shift.Status = ExamShiftWindow.Completed;
        shift.GradingFinalizedAt = now;
        ticket1.Status = ExamTicketStatus.Audited;
        ticket1.IsLocked = true;
        db.LecturerAudits.Add(new LecturerAudit
        {
            Id = Guid.NewGuid(),
            TicketId = ticket1.Id,
            LecturerId = examiner.Id,
            OriginalAiScore = 8.0m,
            AuditedScore = 8.0m,
            OverrideReason = "Đã kiểm tra bài thi.",
            IsLocked = true,
            AuditedAt = now
        });
        await db.SaveChangesAsync();

        var publishRes = await new PublishGradesCommandHandler(db).Handle(
            new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);
        publishRes.IsSuccess.Should().BeTrue(publishRes.Error);
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == session.Id)).Status.Should().Be("in_progress");
    }
}
