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
        new KioskSecurityOptions { EnforceMinimumVersion = true, RequiredVersion = "invalid" }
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
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void MissingRequiredVersionFallsBackToMinimumVersionPolicy(string? required)
    {
        var options = new KioskSecurityOptions
        {
            EnforceMinimumVersion = true,
            MinimumSupportedVersion = "0.3.0",
            RequiredVersion = required
        };

        options.ValidateEntry("desktop-kiosk-0.3.0").Should().BeNull();
        options.TicketBuild("desktop-kiosk-0.4.0").Should().Be("0.4.0");
        options.TicketBuild("desktop-kiosk-0.2.9").Should().BeNull();
        options.TicketBuild("desktop-kiosk-0.4.0-beta").Should().BeNull();
        options.ValidateEntry("desktop-kiosk-0.2.9").Should().StartWith("UPGRADE_REQUIRED");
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

    [Fact]
    public async Task SubmissionStatus_ReturnsManifestForAuditedTicket_AndFallbackConfigWorksBeforePaperHandover()
    {
        await using var context = new OralExamDbContext(
            new DbContextOptionsBuilder<OralExamDbContext>()
                .UseInMemoryDatabase($"kiosk-audited-manifest-{Guid.NewGuid():N}")
                .Options);
        var studentId = Guid.NewGuid();
        var structure = new OralExamination.Domain.Entities.ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = Guid.NewGuid(),
            Name = "Official Blueprint",
            StructureKind = OralExamination.Domain.Enums.ExamStructureKind.Official,
            Version = 1,
            IsActive = true
        };
        var question = new OralExamination.Domain.Entities.ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = structure.CourseId,
            Title = "Q1",
            Content = "Prompt 1",
            IsActive = true
        };
        var examSet = new OralExamination.Domain.Entities.ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = structure.CourseId,
            StructureId = structure.Id,
            SetCode = "SET-AUD",
            IsActive = true
        };
        examSet.ExamSetQuestions.Add(new OralExamination.Domain.Entities.ExamSetQuestion
        {
            Id = Guid.NewGuid(),
            ExamSetId = examSet.Id,
            ExamQuestionId = question.Id,
            ExamQuestion = question,
            OrderIndex = 1
        });
        var sessionSet = new OralExamination.Domain.Entities.OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            ExamSetId = examSet.Id,
            ExamSet = examSet,
            CourseId = structure.CourseId,
            StructureId = structure.Id,
            Structure = structure
        };
        var submittedAt = DateTime.UtcNow;
        var ticket = new OralExamination.Domain.Entities.StudentExamTicket
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            SessionSetId = sessionSet.Id,
            SessionSet = sessionSet,
            Status = OralExamination.Domain.Enums.ExamTicketStatus.Audited,
            SubmittedAt = submittedAt
        };
        ticket.Submissions.Add(new OralExamination.Domain.Entities.ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = question.Id,
            FollowUpIndex = 0,
            IsFollowUp = false,
            WrittenAnswerText = "Final essay answer",
            GradingStatus = "audited",
            SubmittedAt = submittedAt
        });
        context.AddRange(structure, question, examSet, sessionSet, ticket);
        await context.SaveChangesAsync();

        var statusResult = await new OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSubmissionStatus.GetOfficialExamSubmissionStatusQueryHandler(context)
            .Handle(new(ActorUserId: studentId, TicketId: ticket.Id), CancellationToken.None);

        statusResult.IsSuccess.Should().BeTrue();
        statusResult.Value!.Status.Should().Be(OralExamination.Domain.Enums.ExamTicketStatus.Audited);
        statusResult.Value.ExamConfigVersion.Should().Be($"{structure.Id:N}.1");
        statusResult.Value.RequiredAnswers.Should().ContainSingle();

        ticket.Status = OralExamination.Domain.Enums.ExamTicketStatus.Locked;
        ticket.IsLocked = true;
        await context.SaveChangesAsync();

        var lockedResult = await new OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSubmissionStatus.GetOfficialExamSubmissionStatusQueryHandler(context)
            .Handle(new(ActorUserId: studentId, TicketId: ticket.Id), CancellationToken.None);
        lockedResult.IsSuccess.Should().BeTrue();
        lockedResult.Value!.Status.Should().Be(OralExamination.Domain.Enums.ExamTicketStatus.Locked);
        lockedResult.Value.RequiredAnswers.Should().ContainSingle();

        var unsubmittedLockedTicket = new OralExamination.Domain.Entities.StudentExamTicket
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            SessionSetId = sessionSet.Id,
            SessionSet = sessionSet,
            Status = OralExamination.Domain.Enums.ExamTicketStatus.Locked,
            SubmittedAt = null
        };
        context.StudentExamTickets.Add(unsubmittedLockedTicket);
        await context.SaveChangesAsync();

        var suspendedResult = await new OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSubmissionStatus.GetOfficialExamSubmissionStatusQueryHandler(context)
            .Handle(new(ActorUserId: studentId, TicketId: unsubmittedLockedTicket.Id), CancellationToken.None);
        suspendedResult.IsSuccess.Should().BeTrue();
        suspendedResult.Value!.RequiredAnswers.Should().BeNull();

        new KioskSecurityOptions().RequiredVersion.Should().BeNull();
        var unallocatedTicket = new OralExamination.Domain.Entities.StudentExamTicket { Id = Guid.NewGuid() };
        TicketConfiguration.Version(unallocatedTicket, structure).Should().Be($"{structure.Id:N}.1");
    }
}
