using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class OfficialDeviceBindingPolicyPostgresTests(PostgresFixture fixture)
{
    private const string DeviceId = "DEVICE-POLICY-POSTGRES-0001";
    private const string PreviousMigration = "20261213124131_AddShiftFocusMonitoring";

    private static async Task<(StudentExamTicket Previous, StudentExamTicket Current)> SeedPairAsync(
        OralExamDbContext context, string previousStatus)
    {
        var data = await TestData.OfficialAsync(context);
        data.Ticket.Status = previousStatus;
        data.Ticket.DeviceId = DeviceId;
        data.Ticket.DeviceLockedAt = DateTime.UtcNow;
        data.Ticket.Shift.EnforceUniqueDevice = false;
        var nextStudent = new User
        {
            Email = $"{Guid.NewGuid():N}@reuse.example.test", FullName = "Next student",
            Role = UserRole.Student, IsActive = true
        };
        var candidate = new OfficialExamCandidate
        {
            SessionId = data.Ticket.Shift.SessionId, Student = nextStudent,
            ImportedBy = data.Academic.Lecturer.Id, ImportedAt = DateTime.UtcNow
        };
        var current = new StudentExamTicket
        {
            Shift = data.Ticket.Shift, Student = nextStudent, Candidate = candidate,
            SeatNumber = 2, Status = ExamTicketStatus.Scheduled
        };
        context.StudentExamTickets.Add(current);
        await context.SaveChangesAsync();
        return (data.Ticket, current);
    }

    [Theory]
    [InlineData(ExamTicketStatus.Scheduled, true)]
    [InlineData(ExamTicketStatus.InProgress, true)]
    [InlineData(ExamTicketStatus.Locked, true)]
    [InlineData(ExamTicketStatus.Submitted, false)]
    [InlineData(ExamTicketStatus.AiGraded, false)]
    [InlineData(ExamTicketStatus.Audited, false)]
    [InlineData(ExamTicketStatus.Published, false)]
    public async Task PolicyQueryAndIndex_KeepActiveBindingsAndAllowOnlyTerminalReuse(
        string previousStatus, bool holdsDevice)
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var context = database.CreateContext();
        var (_, current) = await SeedPairAsync(context, previousStatus);

        (await OfficialExamDeviceBindingPolicy.HasConflictingBindingAsync(context, current, DeviceId, default))
            .Should().Be(holdsDevice);
        current.Shift.EnforceUniqueDevice = true;
        (await OfficialExamDeviceBindingPolicy.HasConflictingBindingAsync(context, current, DeviceId, default))
            .Should().BeTrue("strict policy retains all historical device bindings");
        current.Shift.EnforceUniqueDevice = false;
        current.DeviceId = DeviceId;
        current.DeviceLockedAt = DateTime.UtcNow;

        if (holdsDevice)
        {
            var error = await Assert.ThrowsAsync<DbUpdateException>(() => context.SaveChangesAsync());
            var postgres = error.InnerException.Should().BeOfType<PostgresException>().Subject;
            postgres.SqlState.Should().Be(PostgresErrorCodes.UniqueViolation);
            postgres.ConstraintName.Should().Be("uq_tickets_shift_device");
        }
        else
        {
            await context.SaveChangesAsync();
            (await context.StudentExamTickets.CountAsync(t => t.DeviceId == DeviceId)).Should().Be(2);
        }
    }

    private static async Task<(StudentExamTicket Previous, StudentExamTicket Current)> SeedLegacyPairAsync(
        OralExamDbContext context)
    {
        // The shared fixture writes the current slot model. Recreate the legacy index
        // before assigning the second device binding, while both schemas accept the data.
        var pair = await SeedPairAsync(context, ExamTicketStatus.Locked);
        await context.GetService<IMigrator>().MigrateAsync(PreviousMigration);
        return pair;
    }

    [Fact]
    public async Task Upgrade_AddsLockedPredicateWithoutChangingHistoricalBindings_AndCanRollBack()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var context = database.CreateContext();
        var migrator = context.GetService<IMigrator>();
        var (previous, current) = await SeedLegacyPairAsync(context);
        // Only write columns available at PreviousMigration.
        (await context.StudentExamTickets.Where(t => t.Id == current.Id)
            .ExecuteUpdateAsync(set => set.SetProperty(t => t.Status, ExamTicketStatus.Submitted)
                .SetProperty(t => t.DeviceId, DeviceId))).Should().Be(1);

        await migrator.MigrateAsync();
        (await database.ScalarAsync<string>("SELECT indexdef FROM pg_indexes WHERE indexname='uq_tickets_shift_device'"))
            .Should().Contain("LOCKED");
        (await context.StudentExamTickets.CountAsync(t => t.DeviceId == DeviceId)).Should().Be(2);
        (await context.StudentExamTickets.SingleAsync(t => t.Id == previous.Id)).Status.Should().Be(ExamTicketStatus.Locked);
        await context.Database.MigrateAsync();
        (await context.Database.GetPendingMigrationsAsync()).Should().BeEmpty();

        await migrator.MigrateAsync(PreviousMigration);
        (await database.ScalarAsync<string>("SELECT indexdef FROM pg_indexes WHERE indexname='uq_tickets_shift_device'"))
            .Should().NotContain("LOCKED");
        (await context.StudentExamTickets.CountAsync(t => t.DeviceId == DeviceId)).Should().Be(2);
    }

    [Fact]
    public async Task Upgrade_ConflictingLegacyActiveBindings_FailsWithoutRewritingTicketsOrMigrationHistory()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var context = database.CreateContext();
        var migrator = context.GetService<IMigrator>();
        var (_, current) = await SeedLegacyPairAsync(context);
        // The old index allowed a scheduled ticket to share a locked device.
        (await context.StudentExamTickets.Where(t => t.Id == current.Id)
            .ExecuteUpdateAsync(set => set.SetProperty(t => t.DeviceId, DeviceId))).Should().Be(1);

        var error = await Assert.ThrowsAsync<PostgresException>(() => migrator.MigrateAsync());
        error.SqlState.Should().Be(PostgresErrorCodes.UniqueViolation);
        (await context.Database.GetAppliedMigrationsAsync()).Last().Should().Be(PreviousMigration);
        (await context.StudentExamTickets.CountAsync(t => t.DeviceId == DeviceId)).Should().Be(2);
        (await database.ScalarAsync<string>("SELECT indexdef FROM pg_indexes WHERE indexname='uq_tickets_shift_device'"))
            .Should().NotContain("LOCKED");
    }
}
