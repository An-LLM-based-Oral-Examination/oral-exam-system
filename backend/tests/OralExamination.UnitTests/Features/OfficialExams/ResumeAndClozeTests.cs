using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class ResumeAndClozeTests
{
    [Theory]
    [InlineData("HOLD")]
    [InlineData("RESUME_READY")]
    [InlineData("BLOCKED")]
    public void PendingOrDeniedCannotSubmit(string state)
    {
        var ticket = new StudentExamTicket { ResumeState = state };
        Assert.Equal("CONFLICT: SESSION_RESUME_REQUIRED",
            OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(ticket, null, null, false));
    }

    [Fact]
    public void SealedRetryCannotAccessExam()
    {
        var ticket = new StudentExamTicket { ResumeState = "SYNC_ONLY" };
        Assert.Equal("CONFLICT: SESSION_SYNC_ONLY",
            OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(ticket, null, null, false, requiresExamAccess: true));
    }

    [Fact]
    public void CompensatedDeadlineIsPerTicketEvenWithoutNavigationProperty()
    {
        var shift = new RealExamSessionShift { EndTime = DateTime.UtcNow };
        var deadline = shift.EndTime.AddMinutes(4);
        var ticket = new StudentExamTicket { ExamDeadlineUtc = deadline, CompensatedSeconds = 240 };
        Assert.Equal(deadline, ExamShiftWindow.EndFor(ticket, shift));
        Assert.Equal(shift.EndTime, ExamShiftWindow.EndFor(new StudentExamTicket(), shift));
    }

    [Theory]
    [InlineData("Learn [1:cus____].\n\nShow [2:re_____].", true)]
    [InlineData("Learn [1:cus____]. Show [2:re_____].", false)]
    [InlineData("Learn [1:cus____].\n\nShow [1:re_____].", false)]
    [InlineData("Learn [1:cut____].\n\nShow [2:re_____].", false)]
    [InlineData("Learn [1:customs].\n\nShow [2:re_____].", false)]
    public void ClozeMatchesPassagesAndHints(string content, bool valid)
    {
        var slot = new ExamStructureSlot {
            ItemGroupsJson = SlotPresentationRules.Serialize(new[] { new ItemGroupRule("CLOZE", "Words", 2, 1, 2) })
        };
        var items = new[] { "customs", "respect" }.Select((word, index) =>
            new ExamQuestionItem { OrderIndex = index + 1, PromptText = word, ExpectedAnswer = word });
        Assert.Equal(valid, SlotPresentationRules.CheckQuestion(slot, null, items, content) == null);
    }
}
