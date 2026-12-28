using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class KioskVersionPolicyTests
{
    [Fact]
    public void EntryRequiresConfiguredBuildAndValidStructure()
    {
        var options = new KioskSecurityOptions { EnforceMinimumVersion = true, RequiredVersion = "0.3.0" };
        options.ValidateEntry("desktop-kiosk-0.3.0").Should().BeNull();
        options.ValidateEntry("desktop-kiosk-0.4.0").Should().StartWith("UPGRADE_REQUIRED");
        options.ValidateEntry(null).Should().StartWith("UPGRADE_REQUIRED");
        new KioskSecurityOptions { EnforceMinimumVersion = true, RequiredVersion = "" }
            .ValidateEntry("0.3.0").Should().Contain("UNAVAILABLE");
        var ticket = new OralExamination.Domain.Entities.StudentExamTicket();
        TicketConfiguration.Version(ticket).Should().BeNull();
        var structure = new OralExamination.Domain.Entities.ExamStructure { Version = 3 };
        var set = new OralExamination.Domain.Entities.OfficialExamSessionSet { Structure = structure, StructureId = structure.Id };
        ticket.SessionSet = set;
        ticket.SessionSetId = set.Id;
        TicketConfiguration.Version(ticket).Should().Be($"{structure.Id:N}.3");
        set.RevokedAt = DateTime.UtcNow;
        TicketConfiguration.Version(ticket).Should().BeNull();
    }

    [Theory]
    [InlineData("0.1.0", "0.1.0", true)]
    [InlineData("0.1.1", "0.1.0", true)]
    [InlineData("0.0.9", "0.1.0", false)]
    [InlineData("invalid", "0.1.0", false)]
    [InlineData("desktop-kiosk-1.0.0", "0.1.0", true)]
    public void IsSupported_UsesNumericVersionOrdering(string client, string minimum, bool expected)
    {
        KioskVersionPolicy.IsSupported(client, minimum).Should().Be(expected);
    }

    [Fact]
    public async Task UnsupportedVersion_IsRejectedAtCheckInAndHeartbeat()
    {
        await using var context = new OralExamDbContext(
            new DbContextOptionsBuilder<OralExamDbContext>()
                .UseInMemoryDatabase($"kiosk-version-{Guid.NewGuid():N}")
                .Options);
        var options = new KioskSecurityOptions
        {
            EnforceMinimumVersion = true,
            MinimumSupportedVersion = "1.2.0"
        };

        var checkIn = await new CheckInExamTicketCommandHandler(
                context,
                new CheckInExamTicketCommandValidator(),
                kioskSecurityOptions: options)
            .Handle(new(Guid.NewGuid(), Guid.NewGuid(), null, DateTime.UtcNow, "device-windows-001", "1.1.9"), CancellationToken.None);

        checkIn.IsSuccess.Should().BeFalse();
        checkIn.Error.Should().StartWith("UPGRADE_REQUIRED:");

        var heartbeat = await new KioskHeartbeatCommandHandler(context, kioskSecurityOptions: options)
            .Handle(new(
                Guid.NewGuid(),
                Guid.NewGuid(),
                "device-windows-001",
                "session-token-for-kiosk-tests",
                "1.1.9",
                null,
                null,
                true,
                1), CancellationToken.None);

        heartbeat.IsSuccess.Should().BeFalse();
        heartbeat.Error.Should().StartWith("UPGRADE_REQUIRED:");
    }
}
