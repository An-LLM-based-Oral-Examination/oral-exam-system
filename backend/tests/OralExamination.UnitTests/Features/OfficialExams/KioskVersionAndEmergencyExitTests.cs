using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams.Commands.KioskEmergencyExit;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class KioskVersionAndEmergencyExitTests
{
    private const string DeviceId = "device-windows-001";
    private const string SessionToken = "session-token-for-kiosk-tests";
    private const string ReboundSessionToken = "rebound-session-token-for-kiosk-tests";

    [Theory]
    [InlineData("0.1.0", "0.1.0", true)]
    [InlineData("0.1.1", "0.1.0", true)]
    [InlineData("0.0.9", "0.1.0", false)]
    [InlineData("invalid", "0.1.0", false)]
    [InlineData("desktop-kiosk-1.0.0", "0.1.0", true)]
    public void KioskVersionPolicy_UsesNumericVersionOrdering(string client, string minimum, bool expected)
    {
        KioskVersionPolicy.IsSupported(client, minimum).Should().Be(expected);
    }

    [Fact]
    public async Task MinimumVersion_IsEnforcedAtCheckInAndHeartbeat()
    {
        await using var context = CreateContext();
        var options = new KioskSecurityOptions
        {
            EnforceMinimumVersion = true,
            MinimumSupportedVersion = "1.2.0"
        };

        var checkIn = await new CheckInExamTicketCommandHandler(
                context,
                new CheckInExamTicketCommandValidator(),
                kioskSecurityOptions: options)
            .Handle(new(Guid.NewGuid(), Guid.NewGuid(), null, DateTime.UtcNow, DeviceId, "1.1.9"), CancellationToken.None);
        checkIn.IsSuccess.Should().BeFalse();
        checkIn.Error.Should().StartWith("UPGRADE_REQUIRED:");

        var heartbeat = await new KioskHeartbeatCommandHandler(context, kioskSecurityOptions: options)
            .Handle(new(Guid.NewGuid(), Guid.NewGuid(), DeviceId, SessionToken, "1.1.9", null, null, true, 1), CancellationToken.None);
        heartbeat.IsSuccess.Should().BeFalse();
        heartbeat.Error.Should().StartWith("UPGRADE_REQUIRED:");
    }

    [Fact]
    public async Task EmergencyExitChallenge_IsBoundToTicketDeviceSingleUseAndAudited()
    {
        await using var context = CreateContext();
        var (officer, student, ticket) = await SeedActiveTicketAsync(context);
        var clock = new MutableClock(new DateTimeOffset(2026, 12, 2, 3, 30, 0, TimeSpan.Zero));
        var options = new KioskSecurityOptions { EmergencyExitLifetimeSeconds = 120 };

        var issue = await new IssueKioskEmergencyExitChallengeCommandHandler(context, options, clock)
            .Handle(new(officer.Id, ticket.Id, "Máy thi gặp lỗi nghiêm trọng cần thoát khẩn cấp."), CancellationToken.None);

        issue.IsSuccess.Should().BeTrue(issue.Error);
        issue.Value.Challenge.Should().HaveLength(32);
        (await context.KioskEmergencyExitChallenges.SingleAsync()).ChallengeHash
            .Should().NotBe(issue.Value.Challenge);

        var consumeHandler = new ConsumeKioskEmergencyExitChallengeCommandHandler(context, clock);
        var wrongDevice = await consumeHandler.Handle(
            new(student.Id, ticket.Id, "different-device-999", SessionToken, issue.Value.Challenge), CancellationToken.None);
        wrongDevice.IsSuccess.Should().BeFalse();

        var consumed = await consumeHandler.Handle(
            new(student.Id, ticket.Id, DeviceId, SessionToken, issue.Value.Challenge), CancellationToken.None);
        consumed.IsSuccess.Should().BeTrue(consumed.Error);
        consumed.Value.ExitAuthorized.Should().BeTrue();

        var replay = await consumeHandler.Handle(
            new(student.Id, ticket.Id, DeviceId, SessionToken, issue.Value.Challenge), CancellationToken.None);
        replay.IsSuccess.Should().BeFalse();
        replay.Error.Should().Contain("đã dùng");

        (await context.AuditLogs.CountAsync(item => item.Action.StartsWith("KIOSK_EMERGENCY_EXIT_")))
            .Should().Be(2);
    }

    [Fact]
    public async Task EmergencyExitChallenge_RejectsChallengeAfterSessionRebindOnSameDevice()
    {
        await using var context = CreateContext();
        var (officer, student, ticket) = await SeedActiveTicketAsync(context);
        var clock = new MutableClock(new DateTimeOffset(2026, 12, 2, 3, 30, 0, TimeSpan.Zero));

        var issue = await new IssueKioskEmergencyExitChallengeCommandHandler(
                context,
                new KioskSecurityOptions { EmergencyExitLifetimeSeconds = 120 },
                clock)
            .Handle(new(officer.Id, ticket.Id, "Máy thi cần đổi phiên Kiosk nhưng vẫn dùng cùng thiết bị."), CancellationToken.None);
        issue.IsSuccess.Should().BeTrue(issue.Error);

        ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(ReboundSessionToken);
        await context.SaveChangesAsync();

        var result = await new ConsumeKioskEmergencyExitChallengeCommandHandler(context, clock).Handle(
            new(student.Id, ticket.Id, DeviceId, ReboundSessionToken, issue.Value.Challenge), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("không thuộc phiên Kiosk hiện tại");
        (await context.KioskEmergencyExitChallenges.SingleAsync()).ConsumedAt.Should().BeNull();
    }

    [Fact]
    public async Task EmergencyExitChallenge_RejectsExpiredChallenge()
    {
        await using var context = CreateContext();
        var (officer, student, ticket) = await SeedActiveTicketAsync(context);
        var clock = new MutableClock(new DateTimeOffset(2026, 12, 2, 3, 30, 0, TimeSpan.Zero));
        var issue = await new IssueKioskEmergencyExitChallengeCommandHandler(
                context,
                new KioskSecurityOptions { EmergencyExitLifetimeSeconds = 30 },
                clock)
            .Handle(new(officer.Id, ticket.Id, "Máy thi mất nguồn và cần thoát khẩn cấp."), CancellationToken.None);
        issue.IsSuccess.Should().BeTrue(issue.Error);

        clock.Advance(TimeSpan.FromSeconds(31));
        var result = await new ConsumeKioskEmergencyExitChallengeCommandHandler(context, clock).Handle(
            new(student.Id, ticket.Id, DeviceId, SessionToken, issue.Value.Challenge), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("hết hạn");
    }

    private static OralExamDbContext CreateContext() => new(
        new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"kiosk-exit-{Guid.NewGuid():N}")
            .Options);

    private static async Task<(User Officer, User Student, StudentExamTicket Ticket)> SeedActiveTicketAsync(
        OralExamDbContext context)
    {
        var officer = new User { Email = "eo@example.edu", FullName = "EO", Role = UserRole.ExaminationOfficer };
        var student = new User { Email = "student@example.edu", FullName = "Student", Role = UserRole.Student };
        var ticket = new StudentExamTicket
        {
            StudentId = student.Id,
            ShiftId = Guid.NewGuid(),
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = DeviceId,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(SessionToken),
            DeviceLockedAt = DateTime.UtcNow
        };
        context.Users.AddRange(officer, student);
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();
        return (officer, student, ticket);
    }

    private sealed class MutableClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
        public void Advance(TimeSpan duration) => now = now.Add(duration);
    }
}
