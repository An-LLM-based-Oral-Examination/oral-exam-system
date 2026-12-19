using System;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class RecordingPolicyTests
{
    [Fact]
    public void ChoosingEarlierRecordingRestoresItsEvidenceWithoutRefundingAttempts()
    {
        var answer = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(), RecordingCount = 1, AudioObjectKey = "first.webm",
            AudioHashSha256 = "firstHash", AudioVerifiedAt = DateTime.UtcNow,
            TranscriptWhisper = "first", TimeSpentSeconds = 3
        };
        var first = RecordingTake.Capture(answer);
        answer.RecordingCount = 2;
        answer.AudioObjectKey = "second.webm";
        answer.AudioHashSha256 = "secondHash";
        answer.TranscriptWhisper = "second";
        answer.TimeSpentSeconds = 7;

        first.SelectFor(answer);
        Assert.Equal(2, answer.RecordingCount);
        Assert.Equal(1, answer.SelectedTakeNumber);
        Assert.Equal("first.webm", answer.AudioObjectKey);
        Assert.Equal("firstHash", answer.AudioHashSha256);
        Assert.Equal("first", answer.TranscriptWhisper);
        Assert.Equal(3, answer.TimeSpentSeconds);
        answer.RecordingFinalized = true;
        Assert.Throws<InvalidOperationException>(() => first.SelectFor(answer));
        Assert.Throws<InvalidOperationException>(() => first.SelectFor(new ExamQuestionSubmission { Id = Guid.NewGuid() }));
    }

    [Theory]
    [InlineData(1, 1, 1, true)]
    [InlineData(1, 1, null, false)]
    [InlineData(0, 1, 1, false)]
    [InlineData(1, 2, 2, false)]
    [InlineData(2, 2, 1, false)]
    [InlineData(2, 2, 2, true)]
    public void ReplacementRequiresCurrentVersionAndRemainingBudget(int limit, int count, int? expected, bool allowed)
    {
        var slot = new ResolvedSlotRuntimeConfig(null, null, 1, 1, null, 1m, "VoiceOnly", null, false, 0,
            MaxReRecordings: limit);
        var shift = Guid.NewGuid();
        var ticket = Guid.NewGuid();
        var saved = new ExamQuestionSubmission
        {
            TicketId = ticket,
            AudioObjectKey = $"official-exams/{shift:D}/{ticket:D}/answer.webm",
            AudioVerifiedAt = DateTime.UtcNow,
            RecordingCount = count
        };
        bool Replace() => RecordingPolicy.CanReplace(slot, QuestionArchetype.OralStandard, saved, expected, shift);
        Assert.Equal(allowed, Replace());
        Assert.False(RecordingPolicy.CanReplace(slot, QuestionArchetype.AiRoleplay, saved, expected, shift));
        Assert.False(RecordingPolicy.CanReplace(slot, QuestionArchetype.OralStandard, saved, expected, Guid.NewGuid()));
        saved.IsFollowUp = true;
        Assert.False(Replace());
        saved.IsFollowUp = false;
        saved.GradingStartedAt = DateTime.UtcNow;
        Assert.False(Replace());
    }
}
