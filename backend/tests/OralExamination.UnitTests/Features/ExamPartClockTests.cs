using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Infrastructure.Persistence;
using System;
using OralExamination.Application.Features;
using OralExamination.Application.Features.MockExams.Common;
using OralExamination.Domain.Entities;
using Xunit;

namespace OralExamination.UnitTests.Features;

public class ExamPartClockTests
{
    [Fact]
    public async Task MockAdvanceChecksOwnerAndNeverSkipsOrRestartsAPart()
    {
        using var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var session = new MockExamSession
        {
            StudentId = Guid.NewGuid(),
            ExpiresAt = DateTime.UtcNow.AddMinutes(19),
            ResultSectionsJson = System.Text.Json.JsonSerializer.Serialize(new[] {
                new TimedMockSlot(Guid.NewGuid(), 1, "A", 6),
                new TimedMockSlot(Guid.NewGuid(), 2, "B", 7),
                new TimedMockSlot(Guid.NewGuid(), 3, "C", 7) })
        };
        db.MockExamSessions.Add(session);
        await db.SaveChangesAsync();
        var handler = new AdvanceExamPartHandler(db, Mock.Of<IInClassShiftSecurityMonitor>());
        var request = new AdvanceExamPart(session.Id, session.StudentId, 1, false);
        Assert.False((await handler.Handle(request with { StudentId = Guid.NewGuid() }, CancellationToken.None)).IsSuccess);
        Assert.False((await handler.Handle(request with { PartNumber = 2 }, CancellationToken.None)).IsSuccess);
        Assert.Equal(840, (await handler.Handle(request, CancellationToken.None)).Value);
        var deadline = session.ExpiresAt;
        Assert.True((await handler.Handle(request, CancellationToken.None)).IsSuccess);
        await db.Entry(session).ReloadAsync();
        Assert.Equal(deadline, session.ExpiresAt);
        Assert.Equal(1, session.ClosedPartCount);
    }

    [Theory]
    [InlineData(0, 1, false)]
    [InlineData(359.9, 1, false)]
    [InlineData(360, 2, false)]
    [InlineData(780, 3, true)]
    [InlineData(1200, 4, true)]
    public void UsesHalfOpenWindows(double elapsed, int expected, bool canFinish)
    {
        int[] minutes = [6, 7, 7];
        Assert.Equal(expected, ExamPartClock.Active(minutes, elapsed));
        Assert.Equal(canFinish, ExamPartClock.CanFinish(minutes, elapsed));
        Assert.True(ExamPartClock.CanFinish([], elapsed));
        Assert.True(ExamPartClock.CanFinish([20], elapsed));
    }

    [Fact]
    public void ManualCloseRejectsGraceUploadButOpensNextPart()
    {
        var now = DateTime.UtcNow;
        var session = new MockExamSession
        {
            ResultSectionsJson = System.Text.Json.JsonSerializer.Serialize(new[] {
                new TimedMockSlot(Guid.NewGuid(), 1, "A", 6),
                new TimedMockSlot(Guid.NewGuid(), 2, "B", 7) }),
            ExpiresAt = now.AddMinutes(7),
            ClosedPartCount = 1
        };
        var answer = new MockExamAnswer { OrderIndex = 1, Status = "pending" };
        Assert.NotNull(MockSectionClock.Validate(session, answer, now, true));
        answer.OrderIndex = 2;
        Assert.Null(MockSectionClock.Validate(session, answer, now, false));
    }
}
