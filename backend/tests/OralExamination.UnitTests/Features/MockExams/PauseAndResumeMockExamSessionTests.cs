using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.MockExams.Commands;
using OralExamination.Application.Features.MockExams.Queries.ResumeMockExamSession;
using OralExamination.Domain.Entities;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.MockExams;

public sealed class PauseAndResumeMockExamSessionTests
{
    [Fact]
    public async Task Pause_OwnedInProgressSession_SetsPausedAtAndReturnsRemainingSeconds()
    {
        await using var context = CreateDbContext();
        var session = SeedSession(context, "in_progress", expiresAt: DateTime.UtcNow.AddMinutes(10));
        await context.SaveChangesAsync();

        var remaining = await new PauseMockExamSessionCommandHandler(context)
            .Handle(new PauseMockExamSessionCommand(session.Id, session.StudentId), CancellationToken.None);

        remaining.IsSuccess.Should().BeTrue(because: remaining.Error);
        remaining.Value.Should().BeInRange(590, 600);
        session.PausedAt.Should().NotBeNull();
    }

    [Fact]
    public async Task Pause_WrongOwner_ReturnsForbiddenWithoutMutation()
    {
        await using var context = CreateDbContext();
        var session = SeedSession(context, "completed", expiresAt: DateTime.UtcNow.AddMinutes(10));
        await context.SaveChangesAsync();

        var result = await new PauseMockExamSessionCommandHandler(context)
            .Handle(new PauseMockExamSessionCommand(session.Id, Guid.NewGuid()), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("FORBIDDEN:");
        session.PausedAt.Should().BeNull();
    }

    [Fact]
    public async Task Pause_FinishedOwnedSession_ReturnsConflictWithoutMutation()
    {
        await using var context = CreateDbContext();
        var session = SeedSession(context, "completed", expiresAt: DateTime.UtcNow.AddMinutes(10));
        await context.SaveChangesAsync();

        var result = await new PauseMockExamSessionCommandHandler(context)
            .Handle(new PauseMockExamSessionCommand(session.Id, session.StudentId), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT:");
        session.PausedAt.Should().BeNull();
    }

    [Fact]
    public async Task Resume_MissingSession_ReturnsFailure()
    {
        await using var context = CreateDbContext();

        var result = await new ResumeMockExamSessionQueryHandler(context)
            .Handle(new ResumeMockExamSessionQuery(Guid.NewGuid(), Guid.NewGuid()), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Không tìm thấy");
    }

    [Fact]
    public async Task Resume_WrongOwner_ReturnsFailureWithoutUnpausingSession()
    {
        await using var context = CreateDbContext();
        var session = SeedSession(context, "in_progress", DateTime.UtcNow.AddMinutes(10));
        session.PausedAt = DateTime.UtcNow.AddMinutes(-2);
        await context.SaveChangesAsync();

        var result = await new ResumeMockExamSessionQueryHandler(context)
            .Handle(new ResumeMockExamSessionQuery(session.Id, Guid.NewGuid()), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("không có quyền");
        session.PausedAt.Should().NotBeNull();
    }

    [Fact]
    public async Task Resume_PausedOwnedSession_ExtendsExpiryAndReturnsActiveSession()
    {
        await using var context = CreateDbContext();
        var pausedAt = DateTime.UtcNow.AddMinutes(-2);
        var originalExpiry = DateTime.UtcNow.AddMinutes(10);
        var session = SeedSession(context, "in_progress", originalExpiry);
        session.PausedAt = pausedAt;
        await context.SaveChangesAsync();

        var result = await new ResumeMockExamSessionQueryHandler(context)
            .Handle(new ResumeMockExamSessionQuery(session.Id, session.StudentId), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.SessionId.Should().Be(session.Id);
        result.Value.Questions.Should().BeEmpty();
        result.Value.Answers.Should().BeEmpty();
        session.PausedAt.Should().BeNull();
        session.ExpiresAt.Should().BeAfter(originalExpiry.AddMinutes(1));
    }

    private static MockExamSession SeedSession(OralExamDbContext context, string status, DateTime expiresAt)
    {
        var course = new Course
        {
            Id = Guid.NewGuid(), Code = $"C{Guid.NewGuid():N}"[..8], Name = "Course", MaxMockExamsPerDay = 3
        };
        var session = new MockExamSession
        {
            Id = Guid.NewGuid(), StudentId = Guid.NewGuid(), CourseId = course.Id, Course = course,
            Status = status, StartedAt = DateTime.UtcNow.AddMinutes(-5), ExpiresAt = expiresAt
        };
        context.Courses.Add(course);
        context.MockExamSessions.Add(session);
        return session;
    }

    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new OralExamDbContext(options);
    }
}
