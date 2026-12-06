using FluentAssertions;
using Moq;
using OralExamination.Application.Common.Auth;
using OralExamination.Application.Features.Admin.Queries.GetAbuseMetrics;
using Xunit;

namespace OralExamination.UnitTests.Features.Admin;

public sealed class GetAbuseMetricsQueryHandlerTests
{
    [Fact]
    public async Task Handle_UsesCurrentLoginLockoutCountAndReturnsReaderSnapshot()
    {
        var expected = new AbuseMetricsSnapshot(120, 7, 3, "api-process");
        var reader = new Mock<IAbuseMetricsReader>();
        reader.Setup(x => x.Snapshot(3)).Returns(expected);
        var guard = new Mock<ILoginAttemptGuard>();
        guard.SetupGet(x => x.Lockouts).Returns(3);

        var result = await new GetAbuseMetricsQueryHandler(reader.Object, guard.Object)
            .Handle(new GetAbuseMetricsQuery(), CancellationToken.None);

        result.Should().Be(expected);
        reader.Verify(x => x.Snapshot(3), Times.Once);
    }
}
