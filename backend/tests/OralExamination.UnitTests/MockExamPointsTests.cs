using OralExamination.Application.Features.MockExams.Common;
using Xunit;

public class MockExamPointsTests
{
    [Fact]
    public void UsesSnapshotOrderAndLeavesUnansweredSlotsAtZero()
    {
        const string json = """[{"MaxPoints":3},{"MaxPoints":7}]""";
        Assert.Equal(6.8m, MockExamPoints.Total(json, 2, [(2, 8m), (1, 4m)]));
        Assert.Equal(5.6m, MockExamPoints.Total(json, 2, [(2, 8m)]));
        Assert.Equal(6m, MockExamPoints.Total(null, 2, [(2, 8m), (1, 4m)]));
    }
}
