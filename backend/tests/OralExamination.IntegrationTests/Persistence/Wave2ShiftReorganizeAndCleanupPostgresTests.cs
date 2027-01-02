using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.DistributeShiftTickets;
using OralExamination.Application.Features.OfficialExams.Commands.ReorganizeSessionShifts;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamBusySchedules;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class Wave2ShiftReorganizeAndCleanupPostgresTests(PostgresFixture fixture)
{
    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc));
    }

    private sealed class SeededRandomGenerator(int seed) : IOfficialExamRandomGenerator
    {
        private readonly Random _random = new(seed);
        public int NextInt32(int toExclusive) => _random.Next(toExclusive);
    }

    [Fact]
    public async Task GetBusySchedules_OnPostgres_ReturnsCrossCourseActiveShiftsAndExcludesCancelledAndCompleted()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var seed = database.CreateContext();

        var dataA = await TestData.OfficialAsync(seed);
        var officer = new User { Email = $"{Guid.NewGuid():N}@eo.test", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Email = $"{Guid.NewGuid():N}@pr.test", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var courseB = new Course { Code = "SWD991", Name = "Cross Course", SemesterId = dataA.Academic.Course.SemesterId, IsActive = true };
        var sessionB = new OfficialExamSession { Course = courseB, SemesterId = dataA.Academic.Course.SemesterId, Title = "SWD991 FE", ExamDate = new(2026, 11, 20), Status = "scheduled" };

        var start = DateTime.UtcNow.AddDays(5);
        dataA.Ticket.Shift.StartTime = start;
        dataA.Ticket.Shift.EndTime = start.AddHours(1);
        dataA.Ticket.Shift.Status = ExamShiftWindow.Scheduled;

        var activeB = new RealExamSessionShift { Session = sessionB, ShiftName = "Ca 1", RoomLab = "Lab 201", StartTime = start, EndTime = start.AddHours(1), ProctorUserId = proctor.Id, ExaminerUserId = dataA.Academic.Lecturer.Id, Status = ExamShiftWindow.Scheduled };
        var cancelledB = new RealExamSessionShift { Session = sessionB, ShiftName = "Ca Hủy", RoomLab = "Lab 202", StartTime = start, EndTime = start.AddHours(1), ProctorUserId = proctor.Id, ExaminerUserId = dataA.Academic.Lecturer.Id, Status = ExamShiftWindow.Cancelled };
        var completedB = new RealExamSessionShift { Session = sessionB, ShiftName = "Ca Xong", RoomLab = "Lab 203", StartTime = start, EndTime = start.AddHours(1), ProctorUserId = proctor.Id, ExaminerUserId = dataA.Academic.Lecturer.Id, Status = ExamShiftWindow.Completed };

        seed.Users.AddRange(officer, proctor);
        seed.AddRange(courseB, sessionB, activeB, cancelledB, completedB);
        await seed.SaveChangesAsync();

        await using var queryContext = database.CreateContext();
        var result = await new GetOfficialExamBusySchedulesQueryHandler(queryContext).Handle(
            new GetOfficialExamBusySchedulesQuery(officer.Id, UserRole.ExaminationOfficer, dataA.Academic.Course.SemesterId, ExcludeSessionId: dataA.Ticket.Shift.SessionId),
            default);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.Should().ContainSingle(x => x.ShiftId == activeB.Id && x.CourseCode == "SWD991" && x.RoomLab == "Lab 201");
    }

    [Fact]
    public async Task Reorganize_SplitAndMerge_OnPostgres_PassesValidateExamDistributionTriggerAndUniqueIndex()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var now = DateTime.UtcNow;
        var fixedNow = new DateTime(now.Year, now.Month, now.Day, now.Hour, now.Minute, 0, DateTimeKind.Utc);
        var slot1Start = fixedNow.AddDays(5);
        var slot1End = slot1Start.AddHours(1);
        var slot2Start = slot1End.AddHours(1);
        var slot2End = slot2Start.AddHours(1);

        Guid officerId, sessionId, room1Id, room2Id, ticket1Id, ticket2Id, pFreeId, eFreeId;
        await using (var seed = database.CreateContext())
        {
            var data = await TestData.OfficialAsync(seed);
            var semester = await seed.Semesters.SingleAsync(s => s.Id == data.Academic.Course.SemesterId);
            semester.EndDate = DateOnly.FromDateTime(slot2End.AddDays(10));
            var officer = new User { Email = $"{Guid.NewGuid():N}@eo.test", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var p1 = new User { Email = $"{Guid.NewGuid():N}@p1.test", FullName = "Proctor 1", Role = UserRole.Proctor, IsActive = true };
            var p2 = new User { Email = $"{Guid.NewGuid():N}@p2.test", FullName = "Proctor 2", Role = UserRole.Proctor, IsActive = true };
            var pFree = new User { Email = $"{Guid.NewGuid():N}@p3.test", FullName = "Proctor Free", Role = UserRole.Proctor, IsActive = true };
            var e2 = new User { Email = $"{Guid.NewGuid():N}@e2.test", FullName = "Examiner 2", Role = UserRole.Lecturer, IsActive = true };
            var eFree = new User { Email = $"{Guid.NewGuid():N}@e3.test", FullName = "Examiner Free", Role = UserRole.Lecturer, IsActive = true };
            var student2 = new User { Email = $"{Guid.NewGuid():N}@sv2.test", FullName = "Student 2", StudentCode = "SE992002", Role = UserRole.Student, IsActive = true };

            var session = await seed.OfficialExamSessions.SingleAsync(s => s.Id == data.Ticket.Shift.SessionId);
            session.Status = "scheduled";
            session.ExamDistributionMode = ExamDistributionModes.SharedPerShift;
            session.RequiredSetCount = 1;
            session.HandedOverAt = fixedNow.AddHours(-1);

            var origShift = data.Ticket.Shift;
            origShift.ShiftName = "Ca 1 - Phòng 101";
            origShift.RoomLab = "Phòng 101";
            origShift.StartTime = slot1Start;
            origShift.EndTime = slot1End;
            origShift.OriginalStartTime = slot1Start;
            origShift.OriginalEndTime = slot1End;
            origShift.ProctorUserId = p1.Id;
            origShift.ExaminerUserId = data.Academic.Lecturer.Id;
            origShift.Status = ExamShiftWindow.Scheduled;
            origShift.IsExamPublished = false;

            data.Ticket.Status = ExamTicketStatus.Scheduled;
            data.Ticket.AudioObjectKey = null;
            data.Ticket.AudioHashSha256 = null;
            data.Ticket.AudioVerifiedAt = null;
            data.Ticket.AssignExamCode("ENT101-FA26-C1-FE-001");

            var room2 = new RealExamSessionShift
            {
                SessionId = session.Id,
                ShiftName = "Ca 1 - Phòng 102",
                RoomLab = "Phòng 102",
                StartTime = slot1Start,
                EndTime = slot1End,
                OriginalStartTime = slot1Start,
                OriginalEndTime = slot1End,
                MaxSeats = 24,
                ProctorUserId = p2.Id,
                ExaminerUserId = e2.Id,
                Status = ExamShiftWindow.Scheduled,
                IsExamPublished = false
            };
            var cand2 = new OfficialExamCandidate { SessionId = session.Id, StudentId = student2.Id, ImportedBy = officer.Id, ImportedAt = fixedNow };
            var ticket2 = new StudentExamTicket
            {
                Shift = room2,
                StudentId = student2.Id,
                Candidate = cand2,
                SessionSetId = data.Ticket.SessionSetId,
                SeatNumber = 1,
                Status = ExamTicketStatus.Scheduled
            };
            ticket2.AssignExamCode("ENT101-FA26-C1-FE-002");

            seed.Users.AddRange(officer, p1, p2, pFree, e2, eFree, student2);
            seed.CourseLecturers.AddRange(
                new CourseLecturer { CourseId = data.Academic.Course.Id, LecturerUserId = e2.Id, AssignedByUser = data.Academic.Lecturer, IsActive = true },
                new CourseLecturer { CourseId = data.Academic.Course.Id, LecturerUserId = eFree.Id, AssignedByUser = data.Academic.Lecturer, IsActive = true });
            seed.RealExamSessionShifts.Add(room2);
            seed.OfficialExamCandidates.Add(cand2);
            seed.StudentExamTickets.Add(ticket2);
            await seed.SaveChangesAsync();

            officerId = officer.Id;
            sessionId = session.Id;
            room1Id = origShift.Id;
            room2Id = room2.Id;
            ticket1Id = data.Ticket.Id;
            ticket2Id = ticket2.Id;
            pFreeId = pFree.Id;
            eFreeId = eFree.Id;
        }

        // 1. SPLIT_TO_NEW_SHIFT: split room2 out to slot2 (moves room2 with ticket2, clears draft SessionSetId/ExamCode, passes PG16 trigger!)
        await using (var ctx = database.CreateContext())
        {
            var handler = new ReorganizeSessionShiftsCommandHandler(ctx, new SeededRandomGenerator(11), new FixedTimeProvider(fixedNow));
            var split = await handler.Handle(new ReorganizeSessionShiftsCommand(
                officerId,
                UserRole.ExaminationOfficer,
                sessionId,
                ShiftReorganizeOperations.SplitToNewShift,
                DryRun: false,
                SourceShiftIds: [room2Id],
                TargetShiftGroupName: "Ca 2",
                TargetStartTime: slot2Start,
                TargetEndTime: slot2End), default);

            split.IsSuccess.Should().BeTrue(split.Error);
            split.Value.ClearedDraftPaperTicketCount.Should().Be(1);
            split.Value.RequiresAdditionalExamSets.Should().BeTrue();
            split.Value.MinimumRequiredSetCount.Should().Be(2);
        }

        // Verify persisted split state and set room2's RoomLab/staff to collide with room1 for MERGE_INTO_SHIFT DryRun collision test
        await using (var prepMerge = database.CreateContext())
        {
            var r1 = await prepMerge.RealExamSessionShifts.SingleAsync(s => s.Id == room1Id);
            var r2 = await prepMerge.RealExamSessionShifts.SingleAsync(s => s.Id == room2Id);
            var t2 = await prepMerge.StudentExamTickets.SingleAsync(t => t.Id == ticket2Id);
            r2.OriginalStartTime.Should().Be(slot2Start);
            t2.SessionSetId.Should().BeNull();
            t2.ExamCode.Should().BeNull();

            // Force room2 to reuse Phòng 101 + room1's Proctor & Examiner in Ca 2 (valid in slot 2, collides when merging back into Ca 1)
            r2.RoomLab = r1.RoomLab;
            r2.ProctorUserId = r1.ProctorUserId;
            r2.ExaminerUserId = r1.ExaminerUserId;
            await prepMerge.SaveChangesAsync();
        }

        // 2. MERGE_INTO_SHIFT DryRun detects room/proctor collisions (offline examiner is allowed across concurrent rooms) & returns valid free suggestions; Commit with RoomOverrides passes PG16 trigger + DistributeShiftTickets
        ReorganizeSessionShiftsResponse dryMerge;
        await using (var ctx = database.CreateContext())
        {
            var handler = new ReorganizeSessionShiftsCommandHandler(ctx, new SeededRandomGenerator(12), new FixedTimeProvider(fixedNow));
            var dryResult = await handler.Handle(new ReorganizeSessionShiftsCommand(
                officerId,
                UserRole.ExaminationOfficer,
                sessionId,
                ShiftReorganizeOperations.MergeIntoShift,
                DryRun: true,
                SourceShiftIds: [room2Id],
                TargetShiftGroupName: "Ca 1",
                TargetStartTime: slot1Start,
                TargetEndTime: slot1End), default);

            dryResult.IsSuccess.Should().BeTrue(dryResult.Error);
            dryResult.Value.Conflicts.Should().HaveCount(2);
            dryResult.Value.Conflicts.Should().NotContain(c => c.Field == "examinerUserId");
            dryMerge = dryResult.Value;
        }

        var roomOverride = new ReorganizeRoomOverrideDto(
            room2Id,
            dryMerge.Conflicts.Single(c => c.Field == "roomLab").SuggestedRoomLab,
            dryMerge.Conflicts.Single(c => c.Field == "proctorUserId").SuggestedProctorUserId ?? pFreeId,
            eFreeId);

        await using (var ctx = database.CreateContext())
        {
            var handler = new ReorganizeSessionShiftsCommandHandler(ctx, new SeededRandomGenerator(13), new FixedTimeProvider(fixedNow));
            var commitMerge = await handler.Handle(new ReorganizeSessionShiftsCommand(
                officerId,
                UserRole.ExaminationOfficer,
                sessionId,
                ShiftReorganizeOperations.MergeIntoShift,
                DryRun: false,
                SourceShiftIds: [room2Id],
                TargetShiftGroupName: "Ca 1",
                TargetStartTime: slot1Start,
                TargetEndTime: slot1End,
                RoomOverrides: [roomOverride]), default);

            commitMerge.IsSuccess.Should().BeTrue(commitMerge.Error);
            commitMerge.Value.Conflicts.Should().BeEmpty();
            commitMerge.Value.MinimumRequiredSetCount.Should().Be(1);
        }

        // Verify DistributeShiftTickets on merged room2 assigns Ca 1's shared set cleanly under PG16 validate_exam_distribution() trigger!
        await using (var distCtx = database.CreateContext())
        {
            var distResult = await new DistributeShiftTicketsCommandHandler(distCtx).Handle(
                new DistributeShiftTicketsCommand(officerId, UserRole.ExaminationOfficer, room2Id, AllowRandomShuffle: false),
                default);
            distResult.IsSuccess.Should().BeTrue(distResult.Error);

            var t1 = await distCtx.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket1Id);
            var t2 = await distCtx.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket2Id);
            t2.SessionSetId.Should().Be(t1.SessionSetId);
        }
    }

    [Fact]
    public async Task Reorganize_DissolveShifts_OnPostgres_PreservesRecipientSeatsExpandsCapacityAndDeletesSourceCleanly()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var fixedNow = new DateTime(2026, 11, 10, 8, 0, 0, DateTimeKind.Utc);
        var s1Start = fixedNow.AddDays(5);
        var s2Start = s1Start.AddHours(2);
        var s3Start = s2Start.AddHours(2);

        Guid officerId, sessionId, ca1Id, ca2Id, ca3Id;
        var preservedSeats = new Dictionary<Guid, (Guid ShiftId, int SeatNumber)>();

        await using (var seed = database.CreateContext())
        {
            var data = await TestData.OfficialAsync(seed);
            var officer = new User { Email = $"{Guid.NewGuid():N}@eo.test", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var p1 = new User { Email = $"{Guid.NewGuid():N}@p1.test", FullName = "P1", Role = UserRole.Proctor, IsActive = true };
            var p2 = new User { Email = $"{Guid.NewGuid():N}@p2.test", FullName = "P2", Role = UserRole.Proctor, IsActive = true };
            var p3 = new User { Email = $"{Guid.NewGuid():N}@p3.test", FullName = "P3", Role = UserRole.Proctor, IsActive = true };

            var session = await seed.OfficialExamSessions.SingleAsync(s => s.Id == data.Ticket.Shift.SessionId);
            session.Status = "scheduled";
            session.ExamDistributionMode = ExamDistributionModes.UniquePerStudent;

            var ca1 = data.Ticket.Shift;
            ca1.ShiftName = "Ca X";
            ca1.RoomLab = "Lab 1";
            ca1.StartTime = s1Start;
            ca1.EndTime = s1Start.AddHours(1);
            ca1.OriginalStartTime = s1Start;
            ca1.OriginalEndTime = s1Start.AddHours(1);
            ca1.MaxSeats = 2;
            ca1.ProctorUserId = p1.Id;
            ca1.ExaminerUserId = data.Academic.Lecturer.Id;
            ca1.Status = ExamShiftWindow.Scheduled;
            ca1.IsExamPublished = false;

            data.Ticket.SeatNumber = 2; // non-1 seat to prove preservation!
            data.Ticket.Status = ExamTicketStatus.Scheduled;
            data.Ticket.AudioObjectKey = null;
            data.Ticket.AudioHashSha256 = null;
            data.Ticket.AudioVerifiedAt = null;
            preservedSeats[data.Ticket.Id] = (ca1.Id, 2);

            var ca2 = new RealExamSessionShift { SessionId = session.Id, ShiftName = "Ca Y", RoomLab = "Lab 2", StartTime = s2Start, EndTime = s2Start.AddHours(1), OriginalStartTime = s2Start, OriginalEndTime = s2Start.AddHours(1), MaxSeats = 2, ProctorUserId = p2.Id, ExaminerUserId = data.Academic.Lecturer.Id, Status = ExamShiftWindow.Scheduled };
            var ca3 = new RealExamSessionShift { SessionId = session.Id, ShiftName = "Ca Z", RoomLab = "Lab 3", StartTime = s3Start, EndTime = s3Start.AddHours(1), OriginalStartTime = s3Start, OriginalEndTime = s3Start.AddHours(1), MaxSeats = 4, ProctorUserId = p3.Id, ExaminerUserId = data.Academic.Lecturer.Id, Status = ExamShiftWindow.Scheduled };

            seed.Users.AddRange(officer, p1, p2, p3);
            seed.RealExamSessionShifts.AddRange(ca2, ca3);

            // 1 existing student in ca2 at seat #2
            var svCa2 = new User { Email = $"{Guid.NewGuid():N}@sv.test", FullName = "SV Ca2", StudentCode = "SE993001", Role = UserRole.Student, IsActive = true };
            var candCa2 = new OfficialExamCandidate { SessionId = session.Id, StudentId = svCa2.Id, ImportedBy = officer.Id, ImportedAt = fixedNow };
            var tCa2 = new StudentExamTicket { Shift = ca2, StudentId = svCa2.Id, Candidate = candCa2, SeatNumber = 2, Status = ExamTicketStatus.Scheduled };
            seed.Users.Add(svCa2);
            seed.OfficialExamCandidates.Add(candCa2);
            seed.StudentExamTickets.Add(tCa2);
            preservedSeats[tCa2.Id] = (ca2.Id, 2);

            // 4 students in ca3 -> need 4 seats, only 2 free -> must expand ca1 & ca2 from MaxSeats=2 to MaxSeats=3!
            for (var i = 1; i <= 4; i++)
            {
                var sv = new User { Email = $"{Guid.NewGuid():N}@sv3{i}.test", FullName = $"SV Ca3 {i}", StudentCode = $"SE99310{i}", Role = UserRole.Student, IsActive = true };
                var cand = new OfficialExamCandidate { SessionId = session.Id, StudentId = sv.Id, ImportedBy = officer.Id, ImportedAt = fixedNow };
                var t = new StudentExamTicket { Shift = ca3, StudentId = sv.Id, Candidate = cand, SeatNumber = i, Status = ExamTicketStatus.Scheduled };
                seed.Users.Add(sv);
                seed.OfficialExamCandidates.Add(cand);
                seed.StudentExamTickets.Add(t);
            }

            await seed.SaveChangesAsync();
            officerId = officer.Id;
            sessionId = session.Id;
            ca1Id = ca1.Id;
            ca2Id = ca2.Id;
            ca3Id = ca3.Id;
        }

        await using (var ctx = database.CreateContext())
        {
            var handler = new ReorganizeSessionShiftsCommandHandler(ctx, new SeededRandomGenerator(19), new FixedTimeProvider(fixedNow));
            var result = await handler.Handle(new ReorganizeSessionShiftsCommand(
                officerId,
                UserRole.ExaminationOfficer,
                sessionId,
                ShiftReorganizeOperations.DissolveShifts,
                DryRun: false,
                SourceShiftIds: [ca3Id],
                DissolveStudentMode: DissolveStudentModes.RedistributeToShifts,
                RecipientShiftIds: [ca1Id, ca2Id],
                ExpandRecipientMaxSeatsUpTo: 4,
                RenumberPreOpenShifts: true), default);

            result.IsSuccess.Should().BeTrue(result.Error);
            result.Value.MovedStudentCount.Should().Be(4);
            result.Value.DeletedShiftCount.Should().Be(1);
        }

        await using var verify = database.CreateContext();
        (await verify.RealExamSessionShifts.AnyAsync(s => s.Id == ca3Id)).Should().BeFalse();
        var ca1After = await verify.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == ca1Id);
        var ca2After = await verify.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == ca2Id);
        ca1After.MaxSeats.Should().Be(3);
        ca2After.MaxSeats.Should().Be(3);
        ca1After.ShiftName.Should().Be("Ca 1");
        ca2After.ShiftName.Should().Be("Ca 2");

        var ticketsAfter = await verify.StudentExamTickets.AsNoTracking().Where(t => t.ShiftId == ca1Id || t.ShiftId == ca2Id).ToListAsync();
        ticketsAfter.Should().HaveCount(6);
        foreach (var (ticketId, (shiftId, seat)) in preservedSeats)
        {
            var found = ticketsAfter.Single(t => t.Id == ticketId);
            found.ShiftId.Should().Be(shiftId);
            found.SeatNumber.Should().Be(seat);
        }
    }

    [Fact]
    public async Task ExamRecoveryIncident_RestrictGuard_OnPostgres_ReturnsConflictWithout23503AcrossAllMutationHandlers()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid officerId, sessionId, shiftId;
        await using (var seed = database.CreateContext())
        {
            var data = await TestData.OfficialAsync(seed);
            var officer = new User { Email = $"{Guid.NewGuid():N}@eo.test", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var proctor = new User { Email = $"{Guid.NewGuid():N}@pr.test", FullName = "PR", Role = UserRole.Proctor, IsActive = true };

            var session = await seed.OfficialExamSessions.SingleAsync(s => s.Id == data.Ticket.Shift.SessionId);
            session.Status = "scheduled";

            data.Ticket.Shift.StartTime = DateTime.UtcNow.AddDays(5);
            data.Ticket.Shift.EndTime = DateTime.UtcNow.AddDays(5).AddHours(1);
            data.Ticket.Shift.ProctorUserId = proctor.Id;
            data.Ticket.Shift.ExaminerUserId = data.Academic.Lecturer.Id;
            data.Ticket.Shift.Status = ExamShiftWindow.Scheduled;
            data.Ticket.Shift.IsExamPublished = false;

            data.Ticket.Status = ExamTicketStatus.Scheduled;
            data.Ticket.AudioObjectKey = null;
            data.Ticket.AudioHashSha256 = null;
            data.Ticket.AudioVerifiedAt = null;

            seed.Users.AddRange(officer, proctor);
            seed.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
            {
                Id = Guid.NewGuid(),
                TicketId = data.Ticket.Id,
                Kind = "SESSION_INTERRUPTED",
                DetectedAt = DateTime.UtcNow.AddMinutes(-5),
                ReportedAt = DateTime.UtcNow.AddMinutes(-4),
                Status = "OPEN"
            });
            await seed.SaveChangesAsync();

            officerId = officer.Id;
            sessionId = session.Id;
            shiftId = data.Ticket.ShiftId;
        }

        await using var ctx = database.CreateContext();

        var del = await new DeleteExamShiftCommandHandler(ctx).Handle(
            new DeleteExamShiftCommand(officerId, UserRole.ExaminationOfficer, shiftId, RevokeUnusedTickets: true), default);
        del.IsSuccess.Should().BeFalse();
        del.Error.Should().Be(ShiftMutationErrors.HasUsedTickets);

        var cancel = await new UpdateExamShiftStatusCommandHandler(ctx).Handle(
            new UpdateExamShiftStatusCommand(officerId, UserRole.ExaminationOfficer, shiftId, ExamShiftWindow.Cancelled, "Lý do"), default);
        cancel.IsSuccess.Should().BeFalse();
        cancel.Error.Should().StartWith("CONFLICT:");

        var dissolve = await new ReorganizeSessionShiftsCommandHandler(ctx).Handle(
            new ReorganizeSessionShiftsCommand(officerId, UserRole.ExaminationOfficer, sessionId, ShiftReorganizeOperations.DissolveShifts, DryRun: false, SourceShiftIds: [shiftId], DissolveStudentMode: DissolveStudentModes.ReturnToWaitingList), default);
        dissolve.IsSuccess.Should().BeFalse();
        dissolve.Error.Should().StartWith("CONFLICT:");

        var forceDeleteSession = await new DeleteOfficialExamSessionCommandHandler(ctx).Handle(
            new DeleteOfficialExamSessionCommand(officerId, UserRole.ExaminationOfficer, sessionId, ForceCleanDraftSession: true), default);
        forceDeleteSession.IsSuccess.Should().BeFalse();
        forceDeleteSession.Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task UpdateExamShift_EvictOverflowToWaitingList_OnPostgres_CompactsSparseSeatsWithoutUniqueSeatCollision()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid officerId, shiftId, proctorId, examinerId;
        DateTime start, end;

        await using (var seed = database.CreateContext())
        {
            var data = await TestData.OfficialAsync(seed);
            var officer = new User { Email = $"{Guid.NewGuid():N}@eo.test", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var proctor = new User { Email = $"{Guid.NewGuid():N}@pr.test", FullName = "PR", Role = UserRole.Proctor, IsActive = true };

            start = DateTime.UtcNow.AddDays(5);
            end = start.AddHours(1);
            var semester = await seed.Semesters.SingleAsync(item => item.Id == data.Academic.Course.SemesterId);
            semester.StartDate = DateOnly.FromDateTime(start.AddDays(-1));
            semester.EndDate = DateOnly.FromDateTime(end.AddDays(1));
            var shift = data.Ticket.Shift;
            shift.StartTime = start;
            shift.EndTime = end;
            shift.MaxSeats = 10;
            shift.ProctorUserId = proctor.Id;
            shift.ExaminerUserId = data.Academic.Lecturer.Id;
            shift.Status = ExamShiftWindow.Scheduled;
            shift.IsExamPublished = false;

            data.Ticket.SeatNumber = 1;
            data.Ticket.Status = ExamTicketStatus.Scheduled;
            data.Ticket.AudioObjectKey = null;
            data.Ticket.AudioHashSha256 = null;
            data.Ticket.AudioVerifiedAt = null;
            data.Ticket.SessionSetId = null;

            seed.Users.AddRange(officer, proctor);
            foreach (var seat in new[] { 5, 8, 9 })
            {
                var sv = new User { Email = $"{Guid.NewGuid():N}@sv{seat}.test", FullName = $"SV {seat}", StudentCode = $"SE99400{seat}", Role = UserRole.Student, IsActive = true };
                var cand = new OfficialExamCandidate { SessionId = shift.SessionId, StudentId = sv.Id, ImportedBy = officer.Id, ImportedAt = DateTime.UtcNow };
                seed.Users.Add(sv);
                seed.OfficialExamCandidates.Add(cand);
                seed.StudentExamTickets.Add(new StudentExamTicket { ShiftId = shift.Id, StudentId = sv.Id, Candidate = cand, SeatNumber = seat, Status = ExamTicketStatus.Scheduled });
            }

            await seed.SaveChangesAsync();
            officerId = officer.Id;
            shiftId = shift.Id;
            proctorId = proctor.Id;
            examinerId = data.Academic.Lecturer.Id;
        }

        await using (var ctx = database.CreateContext())
        {
            var result = await new UpdateExamShiftCommandHandler(ctx).Handle(
                new UpdateExamShiftCommand(officerId, UserRole.ExaminationOfficer, shiftId, "Shrunk Shift", "IT-LAB", start, end, proctorId, examinerId, MaxSeats: 3, EvictOverflowToWaitingList: true),
                default);
            result.IsSuccess.Should().BeTrue(result.Error);
        }

        await using var verify = database.CreateContext();
        var updatedShift = await verify.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shiftId);
        updatedShift.MaxSeats.Should().Be(3);
        var seats = await verify.StudentExamTickets.AsNoTracking().Where(t => t.ShiftId == shiftId).OrderBy(t => t.SeatNumber).Select(t => t.SeatNumber).ToListAsync();
        seats.Should().Equal(1, 2, 3);
        (await verify.AuditLogs.CountAsync(a => a.Action == "UPDATE_OFFICIAL_EXAM_SHIFT_CAPACITY_EVICTED" && a.EntityId == shiftId)).Should().Be(1);
    }

    [Fact]
    public async Task DeleteOfficialExamSession_ForceCleanDraftSession_OnPostgres_CleansAtomicallyAndRestoresExamSetToOfficialBank()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        Guid officerId, sessionId, examSetId, assignmentId;

        await using (var seed = database.CreateContext())
        {
            var data = await TestData.OfficialAsync(seed);
            var officer = new User { Email = $"{Guid.NewGuid():N}@eo.test", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var head = new User { Email = $"{Guid.NewGuid():N}@dh.test", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };

            var session = await seed.OfficialExamSessions.SingleAsync(s => s.Id == data.Ticket.Shift.SessionId);
            session.Status = "scheduled";
            session.HandedOverAt = DateTime.UtcNow.AddMinutes(-5);
            session.HandedOverBy = head.Id;

            data.Ticket.Shift.StartTime = DateTime.UtcNow.AddDays(5);
            data.Ticket.Shift.EndTime = DateTime.UtcNow.AddDays(5).AddHours(1);
            data.Ticket.Shift.Status = ExamShiftWindow.Scheduled;
            data.Ticket.Shift.IsExamPublished = false;

            data.Ticket.Status = ExamTicketStatus.Scheduled;
            data.Ticket.AudioObjectKey = null;
            data.Ticket.AudioHashSha256 = null;
            data.Ticket.AudioVerifiedAt = null;

            var assignment = new ExamAuthoringAssignment
            {
                CourseId = data.Academic.Course.Id,
                SessionId = session.Id,
                StructureId = session.ExamStructureId!.Value,
                LecturerId = data.Academic.Lecturer.Id,
                AssignedBy = head.Id,
                SetCount = 1,
                Deadline = DateTime.UtcNow.AddDays(3)
            };

            seed.Users.AddRange(officer, head);
            seed.ExamAuthoringAssignments.Add(assignment);
            await seed.SaveChangesAsync();

            // Link the official bank ExamSet to this draft session's authoring assignment (real PG16 ck_exam_sets_status keeps status = OFFICIAL while handed over via official_exam_session_sets)
            examSetId = data.Ticket.SessionSet!.ExamSetId;
            assignmentId = assignment.Id;
            await database.ExecuteAsync(
                $"UPDATE exam_sets SET assignment_id = '{assignmentId}' WHERE id = '{examSetId}';");

            officerId = officer.Id;
            sessionId = session.Id;
        }

        await using (var ctx = database.CreateContext())
        {
            var result = await new DeleteOfficialExamSessionCommandHandler(ctx).Handle(
                new DeleteOfficialExamSessionCommand(officerId, UserRole.ExaminationOfficer, sessionId, ForceCleanDraftSession: true),
                default);
            result.IsSuccess.Should().BeTrue(result.Error);
        }

        await using var verify = database.CreateContext();
        (await verify.OfficialExamSessions.AnyAsync(s => s.Id == sessionId)).Should().BeFalse();
        (await verify.RealExamSessionShifts.AnyAsync(s => s.SessionId == sessionId)).Should().BeFalse();
        (await verify.OfficialExamCandidates.AnyAsync(c => c.SessionId == sessionId)).Should().BeFalse();
        (await verify.OfficialExamSessionSets.AnyAsync(ss => ss.SessionId == sessionId)).Should().BeFalse();
        (await verify.ExamAuthoringAssignments.AnyAsync(a => a.Id == assignmentId)).Should().BeFalse();

        // ExamSet preserved in DB, status remains OFFICIAL (bank), AssignmentId detached
        var restoredSet = await verify.ExamSets.AsNoTracking().SingleAsync(e => e.Id == examSetId);
        restoredSet.Status.Should().Be(ExamSetStatus.Official);
        restoredSet.AssignmentId.Should().BeNull();
        (await verify.AuditLogs.CountAsync(a => a.Action == "EXAM_SET_REVOKED" && a.EntityId == examSetId)).Should().Be(1);
        (await verify.AuditLogs.CountAsync(a => a.Action == "OFFICIAL_EXAM_SESSION_DELETED" && a.EntityId == sessionId)).Should().Be(1);
    }

    [Fact]
    public async Task Reorganize_MergeUniquePerStudentAndSoftCancelWithin15Minutes_OnPostgres_PassesUniqueIndexesAndGuards()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var now = DateTime.UtcNow;
        var fixedNow = new DateTime(now.Year, now.Month, now.Day, now.Hour, now.Minute, 0, DateTimeKind.Utc);
        var slot1Start = fixedNow.AddDays(4);
        var slot1End = slot1Start.AddHours(1);
        var slot2Start = slot1End.AddHours(1);
        var slot2End = slot2Start.AddHours(1);

        Guid officerId, sessionId, ca1Id, ca2Id, soonShiftId, ticket2Id;
        await using (var seed = database.CreateContext())
        {
            var data = await TestData.OfficialAsync(seed);
            var semester = await seed.Semesters.SingleAsync(s => s.Id == data.Academic.Course.SemesterId);
            semester.EndDate = DateOnly.FromDateTime(slot2End.AddDays(10));

            var officer = new User { Email = $"{Guid.NewGuid():N}@eo.test", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var p1 = new User { Email = $"{Guid.NewGuid():N}@p1.test", FullName = "P1", Role = UserRole.Proctor, IsActive = true };
            var p2 = new User { Email = $"{Guid.NewGuid():N}@p2.test", FullName = "P2", Role = UserRole.Proctor, IsActive = true };
            var p3 = new User { Email = $"{Guid.NewGuid():N}@p3.test", FullName = "P3", Role = UserRole.Proctor, IsActive = true };
            var e2 = new User { Email = $"{Guid.NewGuid():N}@e2.test", FullName = "E2", Role = UserRole.Lecturer, IsActive = true };
            var sv2 = new User { Email = $"{Guid.NewGuid():N}@sv2.test", FullName = "SV2", StudentCode = "SE995002", Role = UserRole.Student, IsActive = true };

            var session = await seed.OfficialExamSessions.SingleAsync(s => s.Id == data.Ticket.Shift.SessionId);
            session.Status = "scheduled";
            session.ExamDistributionMode = ExamDistributionModes.UniquePerStudent;

            var ca1 = data.Ticket.Shift;
            ca1.ShiftName = "Ca 1";
            ca1.RoomLab = "Lab 301";
            ca1.StartTime = slot1Start;
            ca1.EndTime = slot1End;
            ca1.OriginalStartTime = slot1Start;
            ca1.OriginalEndTime = slot1End;
            ca1.ProctorUserId = p1.Id;
            ca1.ExaminerUserId = data.Academic.Lecturer.Id;
            ca1.Status = ExamShiftWindow.Scheduled;
            ca1.IsExamPublished = false;

            data.Ticket.Status = ExamTicketStatus.Scheduled;
            data.Ticket.AudioObjectKey = null;
            data.Ticket.AudioHashSha256 = null;
            data.Ticket.AudioVerifiedAt = null;

            var set2 = new ExamSet { CourseId = data.Academic.Course.Id, StructureId = session.ExamStructureId!.Value, SetCode = "IT-SET-2", Status = ExamSetStatus.Official, IsActive = true };
            var ss2 = new OfficialExamSessionSet { SessionId = session.Id, SemesterId = session.SemesterId, CourseId = data.Academic.Course.Id, ExamSet = set2, StructureId = session.ExamStructureId!.Value, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = fixedNow.AddMinutes(-5) };
            var ca2 = new RealExamSessionShift { SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "Lab 302", StartTime = slot2Start, EndTime = slot2End, OriginalStartTime = slot2Start, OriginalEndTime = slot2End, MaxSeats = 24, ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Scheduled };
            var soonShift = new RealExamSessionShift { SessionId = session.Id, ShiftName = "Ca Sắp Thi", RoomLab = "Lab 303", StartTime = fixedNow.AddMinutes(10), EndTime = fixedNow.AddMinutes(70), OriginalStartTime = fixedNow.AddMinutes(10), OriginalEndTime = fixedNow.AddMinutes(70), MaxSeats = 24, ProctorUserId = p3.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Scheduled };
            var cand2 = new OfficialExamCandidate { SessionId = session.Id, StudentId = sv2.Id, ImportedBy = officer.Id, ImportedAt = fixedNow };
            var ticket2 = new StudentExamTicket { Shift = ca2, StudentId = sv2.Id, Candidate = cand2, SessionSet = ss2, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
            ticket2.AssignExamCode("SWD392-FA26-C2-FE-001");

            seed.Users.AddRange(officer, p1, p2, p3, e2, sv2);
            seed.CourseLecturers.Add(new CourseLecturer { CourseId = data.Academic.Course.Id, LecturerUserId = e2.Id, AssignedByUser = data.Academic.Lecturer, IsActive = true });
            seed.ExamSets.Add(set2);
            seed.OfficialExamSessionSets.Add(ss2);
            seed.RealExamSessionShifts.AddRange(ca2, soonShift);
            seed.OfficialExamCandidates.Add(cand2);
            seed.StudentExamTickets.Add(ticket2);
            await seed.SaveChangesAsync();

            officerId = officer.Id;
            sessionId = session.Id;
            ca1Id = ca1.Id;
            ca2Id = ca2.Id;
            soonShiftId = soonShift.Id;
            ticket2Id = ticket2.Id;
        }

        // 1. MERGE_INTO_SHIFT in UNIQUE_PER_STUDENT clears draft paper & passes PG16 trigger + uq_tickets_shift_session_set
        await using (var ctx = database.CreateContext())
        {
            var handler = new ReorganizeSessionShiftsCommandHandler(ctx, new SeededRandomGenerator(21), new FixedTimeProvider(fixedNow));
            var merged = await handler.Handle(new ReorganizeSessionShiftsCommand(
                officerId,
                UserRole.ExaminationOfficer,
                sessionId,
                ShiftReorganizeOperations.MergeIntoShift,
                DryRun: false,
                SourceShiftIds: [ca2Id],
                TargetShiftGroupName: "Ca 1",
                TargetStartTime: slot1Start,
                TargetEndTime: slot1End), default);

            merged.IsSuccess.Should().BeTrue(merged.Error);
            merged.Value.ClearedDraftPaperTicketCount.Should().Be(1);
        }

        // 2. Soft-cancel shift starting in 10 minutes (< 15m cutoff) requires CancelReason and marks status=cancelled on PG16
        await using (var ctx = database.CreateContext())
        {
            var handler = new ReorganizeSessionShiftsCommandHandler(ctx, new SeededRandomGenerator(22), new FixedTimeProvider(fixedNow));
            var missingReason = await handler.Handle(new ReorganizeSessionShiftsCommand(
                officerId,
                UserRole.ExaminationOfficer,
                sessionId,
                ShiftReorganizeOperations.DissolveShifts,
                DryRun: false,
                SourceShiftIds: [soonShiftId],
                DissolveStudentMode: DissolveStudentModes.ReturnToWaitingList), default);
            missingReason.IsSuccess.Should().BeFalse();
            missingReason.Error.Should().StartWith("UNPROCESSABLE: CANCEL_REASON_REQUIRED:");

            var softCancelled = await handler.Handle(new ReorganizeSessionShiftsCommand(
                officerId,
                UserRole.ExaminationOfficer,
                sessionId,
                ShiftReorganizeOperations.DissolveShifts,
                DryRun: false,
                SourceShiftIds: [soonShiftId],
                DissolveStudentMode: DissolveStudentModes.ReturnToWaitingList,
                CancelReason: "Sự cố mạng phòng Lab 303 trước giờ điểm danh"), default);
            softCancelled.IsSuccess.Should().BeTrue(softCancelled.Error);
            softCancelled.Value.CancelledInsteadOfDeletedCount.Should().Be(1);
        }

        await using var verify = database.CreateContext();
        (await verify.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == soonShiftId)).Status.Should().Be(ExamShiftWindow.Cancelled);
        var savedT2 = await verify.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket2Id);
        savedT2.SessionSetId.Should().BeNull();
        savedT2.ExamCode.Should().BeNull();
        (await verify.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == ca1Id)).ShiftName.Should().Be("Ca 1 - Lab 301");
    }
}
