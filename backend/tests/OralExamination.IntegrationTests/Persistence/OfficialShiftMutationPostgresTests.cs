using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public class OfficialShiftMutationPostgresTests(PostgresFixture fixture)
{
    [Fact]
    public async Task ShiftCapacity_DatabaseEnforcesHardMaximumAndPersistsDefault()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var context = database.CreateContext();
        var data = await TestData.OfficialAsync(context);

        data.Ticket.Shift.MaxSeats.Should().Be(24);
        data.Ticket.Shift.MaxSeats = 41;

        await Assert.ThrowsAsync<DbUpdateException>(() => context.SaveChangesAsync());
    }

    private static async Task<(OfficialData Data, User Officer)> Seed(TestDatabase database, bool empty = false)
    {
        await using var context = database.CreateContext();
        var data = await TestData.OfficialAsync(context);
        var officer = new User { Email = $"{Guid.NewGuid():N}@officer.test", FullName = "Officer",
            Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Email = $"{Guid.NewGuid():N}@proctor.test", FullName = "Proctor",
            Role = UserRole.Proctor, IsActive = true };
        context.Users.AddRange(officer, proctor);
        data.Ticket.Shift.StartTime = DateTime.UtcNow.AddDays(2);
        data.Ticket.Shift.EndTime = DateTime.UtcNow.AddDays(2).AddHours(1);
        data.Ticket.Shift.ProctorUserId = proctor.Id;
        data.Ticket.Shift.ExaminerUserId = data.Academic.Lecturer.Id;
        data.Ticket.Status = ExamTicketStatus.Scheduled;
        data.Ticket.AudioObjectKey = null;
        data.Ticket.AudioHashSha256 = null;
        data.Ticket.AudioVerifiedAt = null;
        if (empty) context.StudentExamTickets.Remove(data.Ticket);
        await context.SaveChangesAsync();
        return (data, officer);
    }

    [Fact]
    public async Task Delete_EmptyShift_RetainsSessionAndQuestionBank()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (data, officer) = await Seed(database, true);
        await using var context = database.CreateContext();
        var result = await new DeleteExamShiftCommandHandler(context).Handle(new(officer.Id, officer.Role, data.Ticket.ShiftId), default);
        result.IsSuccess.Should().BeTrue(result.Error);
        (await context.RealExamSessionShifts.CountAsync(s => s.Id == data.Ticket.ShiftId)).Should().Be(0);
        (await context.OfficialExamSessions.CountAsync(s => s.Id == data.Ticket.Shift.SessionId)).Should().Be(1);
        (await context.ExamQuestions.CountAsync(q => q.Id == data.Question.Id)).Should().Be(1);
        (await context.ExamSets.CountAsync(s => s.Id == data.Ticket.SessionSet!.ExamSetId)).Should().Be(1);
    }

    [Fact]
    public async Task Delete_WithUnusedTicket_ReturnsSpecificConflictAndPreservesRecords()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (data, officer) = await Seed(database);
        await using var context = database.CreateContext();
        var result = await new DeleteExamShiftCommandHandler(context).Handle(new(officer.Id, officer.Role, data.Ticket.ShiftId), default);
        result.Error.Should().Be(ShiftMutationErrors.HasTickets);
        (await context.RealExamSessionShifts.CountAsync(s => s.Id == data.Ticket.ShiftId)).Should().Be(1);
        (await context.StudentExamTickets.CountAsync(t => t.Id == data.Ticket.Id)).Should().Be(1);
        (await context.ExamSets.CountAsync(s => s.Id == data.Ticket.SessionSet!.ExamSetId)).Should().Be(1);
    }

    [Fact]
    public async Task ConcurrentTicketInsert_DeleteWaitsForForeignKeyLockThenReturnsTicketConflict()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (data, officer) = await Seed(database, true);
        await using var inserting = database.CreateContext();
        await using var transaction = await inserting.Database.BeginTransactionAsync();
        inserting.StudentExamTickets.Add(new StudentExamTicket { ShiftId = data.Ticket.ShiftId,
            StudentId = data.Academic.Student.Id, CandidateId = data.Ticket.CandidateId, SeatNumber = 2 });
        await inserting.SaveChangesAsync(); // FK key-share stays held until commit.
        await using var deleting = database.CreateContext();
        await deleting.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)deleting.Database.GetDbConnection()).ProcessID;
        var delete = new DeleteExamShiftCommandHandler(deleting).Handle(new(officer.Id, officer.Role, data.Ticket.ShiftId), default);
        try { await AssertBlocked(database, pid); }
        finally { await transaction.CommitAsync(); }
        (await delete.WaitAsync(TimeSpan.FromSeconds(20))).Error.Should().Be(ShiftMutationErrors.HasTickets);
        await using var verify = database.CreateContext();
        (await verify.RealExamSessionShifts.CountAsync(s => s.Id == data.Ticket.ShiftId)).Should().Be(1);
        (await verify.StudentExamTickets.CountAsync(t => t.ShiftId == data.Ticket.ShiftId)).Should().Be(1);
    }

    [Fact]
    public async Task PublishWins_DeleteWaitsThenReturnsPublishedConflict()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (data, officer) = await Seed(database, false);
        var barrier = new SavingBarrier();
        await using var publishing = database.CreateContext(barrier);
        var publish = new PublishExamShiftCommandHandler(publishing).Handle(new(data.Ticket.ShiftId, officer.Id, officer.Role), default);
        await barrier.Entered.Task.WaitAsync(TimeSpan.FromSeconds(20));
        await using var deleting = database.CreateContext();
        await deleting.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)deleting.Database.GetDbConnection()).ProcessID;
        var delete = new DeleteExamShiftCommandHandler(deleting).Handle(new(officer.Id, officer.Role, data.Ticket.ShiftId), default);
        try { await AssertBlocked(database, pid); }
        finally { barrier.Release.TrySetResult(); }
        (await publish.WaitAsync(TimeSpan.FromSeconds(20))).IsSuccess.Should().BeTrue();
        (await delete.WaitAsync(TimeSpan.FromSeconds(20))).Error.Should().Be(ShiftMutationErrors.Published);
        await using var verify = database.CreateContext();
        (await verify.RealExamSessionShifts.SingleAsync(s => s.Id == data.Ticket.ShiftId)).IsExamPublished.Should().BeTrue();
    }

    [Fact]
    public async Task ConcurrentTicketUse_UpdateWaitsOnTicketThenRejectsUsedTicket()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (data, officer) = await Seed(database);
        // Use a valid proctor independently of the officer who administers this shift.
        await using (var seed = database.CreateContext())
        {
            var proctor = new User { Email = "proctor@official.test", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
            seed.Users.Add(proctor);
            var shift = await seed.RealExamSessionShifts.SingleAsync(s => s.Id == data.Ticket.ShiftId);
            shift.ProctorUserId = proctor.Id;
            data.Ticket.Shift.ProctorUserId = proctor.Id;
            await seed.SaveChangesAsync();
        }
        await using var usingTicket = database.CreateContext();
        await using var transaction = await usingTicket.Database.BeginTransactionAsync();
        var ticket = await usingTicket.StudentExamTickets.SingleAsync(t => t.Id == data.Ticket.Id);
        ticket.Status = ExamTicketStatus.InProgress;
        await usingTicket.SaveChangesAsync(); // Hold ticket row lock before management checks.
        await using var updating = database.CreateContext();
        await updating.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)updating.Database.GetDbConnection()).ProcessID;
        var shiftData = data.Ticket.Shift;
        var update = new UpdateExamShiftCommandHandler(updating).Handle(new(officer.Id, officer.Role, shiftData.Id,
            "Changed", "Changed", DateTime.UtcNow.AddDays(3), DateTime.UtcNow.AddDays(3).AddHours(1),
            shiftData.ProctorUserId!.Value, data.Academic.Lecturer.Id), default);
        try { await AssertBlocked(database, pid); }
        finally { await transaction.CommitAsync(); }
        (await update.WaitAsync(TimeSpan.FromSeconds(20))).Error.Should().Be(ShiftMutationErrors.HasUsedTickets);
        await using var verify = database.CreateContext();
        (await verify.RealExamSessionShifts.SingleAsync(s => s.Id == data.Ticket.ShiftId)).ShiftName.Should().Be("Integration shift");
        (await verify.StudentExamTickets.SingleAsync(t => t.Id == data.Ticket.Id)).Status.Should().Be(ExamTicketStatus.InProgress);
    }

    [Theory]
    [InlineData("status=IN_PROGRESS", false)]
    [InlineData("status=SCHEDULED", true)]
    public async Task Update_PersistedJsonbAttendanceHistory_DistinguishesUsedAndUnusedTickets(string oldValues, bool allowed)
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (data, officer) = await Seed(database);
        Guid proctorId;
        await using (var seed = database.CreateContext())
        {
            var proctor = new User { Email = "audit-proctor@official.test", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
            proctorId = proctor.Id;
            seed.Users.Add(proctor);
            var shift = await seed.RealExamSessionShifts.SingleAsync(s => s.Id == data.Ticket.ShiftId);
            shift.ProctorUserId = proctorId;
            seed.AuditLogs.Add(new AuditLog { UserId = proctorId, Action = "PROCTOR_ATTENDANCE_UPDATED",
                EntityName = "student_exam_tickets", EntityId = data.Ticket.Id,
                OldValues = oldValues, NewValues = "status=SCHEDULED;seat_number=1" });
            await seed.SaveChangesAsync();
        }
        // Read through a new context to exercise the PostgreSQL jsonb value converter.
        await using var updating = database.CreateContext();
        var result = await new UpdateExamShiftCommandHandler(updating).Handle(new(officer.Id, officer.Role,
            data.Ticket.ShiftId, "Updated after attendance", "Lab 2", data.Ticket.Shift.StartTime,
            data.Ticket.Shift.EndTime, proctorId, data.Academic.Lecturer.Id), default);
        result.IsSuccess.Should().Be(allowed, result.Error);
        if (!allowed) result.Error.Should().Be(ShiftMutationErrors.HasUsedTickets);
        await using var verify = database.CreateContext();
        (await verify.RealExamSessionShifts.SingleAsync(s => s.Id == data.Ticket.ShiftId)).ShiftName
            .Should().Be(allowed ? "Updated after attendance" : "Integration shift");
        var audit = await verify.AuditLogs.SingleAsync(a => a.EntityId == data.Ticket.Id && a.Action == "PROCTOR_ATTENDANCE_UPDATED");
        audit.OldValues.Should().Be(oldValues);
        audit.NewValues.Should().Be("status=SCHEDULED;seat_number=1");
    }

    [Fact]
    public async Task DeleteExamTicket_And_DeleteOfficialExamSession_EnforceGuards_AndPreserveParentCatalogs_OnPostgres()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (data, officer) = await Seed(database);

        await using var context = database.CreateContext();

        // Deleting session while shift/ticket exists must fail with 409 CONFLICT
        var blockedSessionDelete = await new DeleteOfficialExamSessionCommandHandler(context)
            .Handle(new DeleteOfficialExamSessionCommand(officer.Id, officer.Role, data.Ticket.Shift.SessionId), default);
        blockedSessionDelete.IsSuccess.Should().BeFalse();
        blockedSessionDelete.Error.Should().StartWith("CONFLICT:");

        // Deleting unused Scheduled ticket succeeds and preserves ExamSet
        var deleteTicketResult = await new DeleteExamTicketCommandHandler(context)
            .Handle(new DeleteExamTicketCommand(officer.Id, officer.Role, data.Ticket.Id), default);
        deleteTicketResult.IsSuccess.Should().BeTrue(deleteTicketResult.Error);
        (await context.StudentExamTickets.CountAsync(t => t.Id == data.Ticket.Id)).Should().Be(0);
        (await context.ExamSets.CountAsync(es => es.Id == data.Ticket.SessionSet!.ExamSetId)).Should().Be(1);

        // Delete empty shift, then empty scheduled session succeeds cleanly
        var deleteShiftResult = await new DeleteExamShiftCommandHandler(context)
            .Handle(new DeleteExamShiftCommand(officer.Id, officer.Role, data.Ticket.ShiftId), default);
        deleteShiftResult.IsSuccess.Should().BeTrue(deleteShiftResult.Error);

        // Deleting session while imported candidate still exists must fail with 409 CONFLICT; removing candidate lets empty scheduled session delete cleanly
        var blockedByCandidate = await new DeleteOfficialExamSessionCommandHandler(context).Handle(new DeleteOfficialExamSessionCommand(officer.Id, officer.Role, data.Ticket.Shift.SessionId), default);
        blockedByCandidate.IsSuccess.Should().BeFalse();
        blockedByCandidate.Error.Should().StartWith("CONFLICT:");
        var remainingCandidates = await context.OfficialExamCandidates.Where(c => c.SessionId == data.Ticket.Shift.SessionId).ToListAsync();
        context.OfficialExamCandidates.RemoveRange(remainingCandidates);
        await context.SaveChangesAsync();
        var blockedBySessionSets = await new DeleteOfficialExamSessionCommandHandler(context).Handle(new DeleteOfficialExamSessionCommand(officer.Id, officer.Role, data.Ticket.Shift.SessionId), default);
        blockedBySessionSets.IsSuccess.Should().BeFalse();
        blockedBySessionSets.Error.Should().StartWith("CONFLICT:");
        var remainingSessionSets = await context.OfficialExamSessionSets.Where(ss => ss.SessionId == data.Ticket.Shift.SessionId).ToListAsync();
        context.OfficialExamSessionSets.RemoveRange(remainingSessionSets);
        await context.SaveChangesAsync();
        var deleteSessionResult = await new DeleteOfficialExamSessionCommandHandler(context)
            .Handle(new DeleteOfficialExamSessionCommand(officer.Id, officer.Role, data.Ticket.Shift.SessionId), default);
        deleteSessionResult.IsSuccess.Should().BeTrue(deleteSessionResult.Error);
        (await context.OfficialExamSessions.CountAsync(s => s.Id == data.Ticket.Shift.SessionId)).Should().Be(0);
    }

    [Fact]
    public async Task PublishWins_UpdateExamTicketWaitsThenReturnsPublishedConflict()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (data, officer) = await Seed(database, false);
        var barrier = new SavingBarrier();
        await using var publishing = database.CreateContext(barrier);
        var publish = new PublishExamShiftCommandHandler(publishing)
            .Handle(new(data.Ticket.ShiftId, officer.Id, officer.Role), default);
        await barrier.Entered.Task.WaitAsync(TimeSpan.FromSeconds(20));

        await using var updating = database.CreateContext();
        await updating.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)updating.Database.GetDbConnection()).ProcessID;
        var update = new UpdateExamTicketCommandHandler(updating).Handle(
            new UpdateExamTicketCommand(officer.Id, officer.Role, data.Ticket.Id, data.Ticket.ShiftId, 3),
            default);

        try { await AssertBlocked(database, pid); }
        finally { barrier.Release.TrySetResult(); }

        (await publish.WaitAsync(TimeSpan.FromSeconds(20))).IsSuccess.Should().BeTrue();
        var updateResult = await update.WaitAsync(TimeSpan.FromSeconds(20));
        updateResult.IsSuccess.Should().BeFalse();
        updateResult.Error.Should().StartWith("CONFLICT:");

        await using var verify = database.CreateContext();
        (await verify.StudentExamTickets.SingleAsync(t => t.Id == data.Ticket.Id)).SeatNumber.Should().Be(data.Ticket.SeatNumber);
    }

    [Fact]
    public async Task UpdateExamTicket_CrossRoomTransferWithExamSetConflict_EnforcesUniqueIndexesOnPostgres()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var (data, officer) = await Seed(database, false);

        Guid targetShiftId;
        await using (var seed = database.CreateContext())
        {
            var student2 = new User
            {
                Email = $"{Guid.NewGuid():N}@student2.test",
                FullName = "Student Two",
                StudentCode = "SE991002",
                Role = UserRole.Student,
                IsActive = true
            };
            // Two occupied seats in the destination require two distinct handed-over papers.
            var original = data.Ticket.SessionSet!;
            seed.OfficialExamSessionSets.Add(new OfficialExamSessionSet
            {
                SessionId = original.SessionId,
                SemesterId = original.SemesterId,
                CourseId = original.CourseId,
                StructureId = original.StructureId,
                HandedOverBy = original.HandedOverBy,
                ExamSet = new ExamSet
                {
                    CourseId = original.CourseId, StructureId = original.StructureId,
                    SetCode = "IT-SPARE", Status = ExamSetStatus.Official
                }
            });
            var targetShift = new RealExamSessionShift
            {
                SessionId = data.Ticket.Shift.SessionId,
                ShiftName = "Integration shift 2",
                RoomLab = "Lab 202",
                StartTime = data.Ticket.Shift.StartTime,
                EndTime = data.Ticket.Shift.EndTime,
                ProctorUserId = officer.Id,
                ExaminerUserId = data.Academic.Lecturer.Id,
                MaxSeats = 24,
                Status = "scheduled",
                IsExamPublished = false
            };
            var candidate2 = new OfficialExamCandidate
            {
                SessionId = data.Ticket.Shift.SessionId,
                StudentId = student2.Id,
                ImportedBy = officer.Id,
                ImportedAt = DateTime.UtcNow
            };
            seed.Users.Add(student2);
            seed.OfficialExamCandidates.Add(candidate2);
            seed.RealExamSessionShifts.Add(targetShift);
            // Occupy seat #1 AND the same SessionSetId in targetShift to trigger uq_tickets_shift_session_set handling on PG16
            seed.StudentExamTickets.Add(new StudentExamTicket
            {
                ShiftId = targetShift.Id,
                StudentId = student2.Id,
                Candidate = candidate2,
                SessionSetId = data.Ticket.SessionSetId,
                SeatNumber = 1,
                Status = ExamTicketStatus.Scheduled
            });
            await seed.SaveChangesAsync();
            targetShiftId = targetShift.Id;
        }

        await using var context = database.CreateContext();
        var handler = new UpdateExamTicketCommandHandler(context);

        // Moving to occupied seat #1 in targetShift must fail cleanly with CONFLICT
        var occupied = await handler.Handle(
            new UpdateExamTicketCommand(officer.Id, officer.Role, data.Ticket.Id, targetShiftId, 1),
            default);
        occupied.IsSuccess.Should().BeFalse();
        occupied.Error.Should().StartWith("CONFLICT:");

        // Auto-seat transfer picks #2 and clears conflicting draft SessionSetId/ExamCode cleanly on real PG16 (Wave 2 spec)
        var moved = await handler.Handle(
            new UpdateExamTicketCommand(officer.Id, officer.Role, data.Ticket.Id, targetShiftId, null),
            default);
        moved.IsSuccess.Should().BeTrue(moved.Error);
        moved.Value.ShiftId.Should().Be(targetShiftId);
        moved.Value.SeatNumber.Should().Be(2);
        moved.Value.SessionSetId.Should().BeNull();
        moved.Value.ExamSetId.Should().BeNull();
        moved.Value.ExamCode.Should().BeNull();

        await using var verify = database.CreateContext();
        var saved = await verify.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == data.Ticket.Id);
        saved.ShiftId.Should().Be(targetShiftId);
        saved.SeatNumber.Should().Be(2);
        saved.SessionSetId.Should().BeNull();
        saved.ExamCode.Should().BeNull();
        (await verify.AuditLogs.CountAsync(a => a.Action == "OFFICIAL_EXAM_TICKET_UPDATED" && a.EntityId == data.Ticket.Id))
            .Should().Be(1);
    }

    private static async Task AssertBlocked(TestDatabase database, int pid)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        await using var observer = new NpgsqlConnection(database.ConnectionString);
        await observer.OpenAsync(timeout.Token);
        while (true)
        {
            await using var command = new NpgsqlCommand("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid = @pid AND wait_event_type = 'Lock')", observer);
            command.Parameters.AddWithValue("pid", pid);
            if ((bool)(await command.ExecuteScalarAsync(timeout.Token))!) return;
            await Task.Delay(25, timeout.Token);
        }
    }

    private sealed class SavingBarrier : SaveChangesInterceptor
    {
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData,
            InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            Entered.TrySetResult();
            await Release.Task.WaitAsync(TimeSpan.FromSeconds(20), cancellationToken);
            return result;
        }
    }
}

