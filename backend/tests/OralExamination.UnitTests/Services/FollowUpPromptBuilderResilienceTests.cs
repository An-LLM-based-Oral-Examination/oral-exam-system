using System;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.QuestionBank;
using Xunit;

namespace OralExamination.UnitTests.Services;

public sealed class FollowUpPromptBuilderResilienceTests
{
    [Theory]
    [InlineData(null, true)]
    [InlineData("", true)]
    [InlineData("   ...?!  ", true)]
    [InlineData("   ...?!\r\n\t ", true)]
    [InlineData("Em không biết ạ.", true)]
    [InlineData("Em không biết ạ.\n", true)]
    [InlineData("Dạ câu này em chưa biết ạ", true)]
    [InlineData("Cho em bỏ qua câu này ạ", true)]
    [InlineData("Dạ câu này em chịu thôi ạ", true)]
    [InlineData("Thầy ơi em không biết ạ", true)]
    [InlineData("Cô ơi cho em bỏ qua câu này ạ", true)]
    [InlineData("k biết", true)]
    [InlineData("ko biết", true)]
    [InlineData("I don't know", true)]
    [InlineData("I really don't know", true)]
    [InlineData("I honestly don't know", true)]
    [InlineData("I'm not sure", true)]
    [InlineData("I'm really not sure", true)]
    [InlineData("I really have no idea", true)]
    [InlineData("No idea, sorry", true)]
    [InlineData("Please skip this", true)]
    [InlineData("Please skip.\n", true)]
    [InlineData("I will pass!\r\n", true)]
    [InlineData("I don't know, but maybe it uses Redis caching?", false)]
    [InlineData("Em chưa biết rõ, nhưng có lẽ dùng AsNoTracking ạ.", false)]
    [InlineData("Callback biết khi nào xong", false)]
    [InlineData("Webhook biết trạng thái đơn", false)]
    [InlineData("He has no ideals", false)]
    [InlineData("not surely", false)]
    [InlineData("Hàm này bỏ qua khoảng trắng thừa", false)]
    [InlineData("Ta bỏ qua trường null khi serialize", false)]
    [InlineData("Tầng API không biết cấu trúc bảng SQL", false)]
    [InlineData("Em chịu trách nhiệm thiết kế API", false)]
    [InlineData("I'm not sure Monday works for me", false)]
    [InlineData("We pass password hash to PBKDF2 verification", false)]
    [InlineData("Skipping validation in domain entity is forbidden", false)]
    [InlineData("Em dùng EF Core AsNoTracking để bỏ qua tracking khi đọc", false)]
    [InlineData("Dòng1\nDòng2\nDòng3\nDòng4\nDòng5\nDòng6\nDòng7\nDòng8\nDòng9\nDòng10\nDòng11\nDòng12\nkhông biết", false)]
    public void IsStudentRefusalOrBlank_ShouldClassifyAccurately_AcrossBoundariesAndNewlines(
        string? transcript,
        bool expectedIsRefusal)
    {
        FollowUpPromptBuilder.IsStudentRefusalOrBlank(transcript).Should().Be(expectedIsRefusal);
    }

    [Theory]
    [InlineData("Hàm này bỏ qua khoảng trắng thừa", "PRN231", "Vậy hàm xử lý ký tự xuống dòng ở giữa chuỗi như thế nào?", true)]
    [InlineData("Tầng API không biết cấu trúc bảng SQL", "SWD392", "Vậy tầng nào chịu trách nhiệm ánh xạ Entity sang bảng dữ liệu?", true)]
    [InlineData("Callback biết khi nào xong", "PRN231", "Nếu callback ném ngoại lệ thì luồng gọi xử lý ra sao?", true)]
    [InlineData("I'm not sure Monday works for me", "PEN401", "Would Tuesday afternoon around two pm work better for your schedule?", true)]
    [InlineData("Please skip.\n", "PEN401", "Would Tuesday afternoon around two pm work better for your schedule?", false)]
    [InlineData("Em không biết ạ.\n", "PRN231", "Vậy tầng nào chịu trách nhiệm ánh xạ Entity sang bảng dữ liệu?", false)]
    public void ResolveFollowUpPrompt_PreservesSubstantiveShortAnswers_AndClearsGenuineRefusals(
        string studentTranscript,
        string courseCode,
        string aiFollowUpPrompt,
        bool shouldKeepPrompt)
    {
        var resolved = FollowUpPromptBuilder.ResolveFollowUpPrompt(
            courseCode: courseCode,
            questionFollowUpPrompt: null,
            aiGeneratedFollowUpPrompt: aiFollowUpPrompt,
            followUpSequence: 1,
            questionContent: "Original question prompt",
            studentTranscript: studentTranscript);

        if (shouldKeepPrompt)
        {
            resolved.Should().Be(aiFollowUpPrompt);
        }
        else
        {
            resolved.Should().BeEmpty();
        }
    }

    [Fact]
    public void IsCourseScopedQuestionAudioKey_ValidatesAllowlist_AndRejectsMalformedKeys()
    {
        var courseId = Guid.NewGuid();
        var validKey = $"exam-media/questions/{courseId:D}/0123456789abcdef0123456789abcdef.mp3";
        var wrongCourseKey = $"exam-media/questions/{Guid.NewGuid():D}/0123456789abcdef0123456789abcdef.mp3";
        var traversalKey = $"exam-media/questions/{courseId:D}/../0123456789abcdef0123456789abcdef.mp3";

        QuestionAuthoringV4Validator.IsCourseScopedQuestionAudioKey(validKey, courseId).Should().BeTrue();
        QuestionAuthoringV4Validator.IsCourseScopedQuestionAudioKey(wrongCourseKey, courseId).Should().BeFalse();
        QuestionAuthoringV4Validator.IsCourseScopedQuestionAudioKey(traversalKey, courseId).Should().BeFalse();
    }

    [Fact]
    public async Task IsStudentRefusalOrBlank_UnderConcurrentBurst_AndLongUtterance_NeverThrowsTimeout()
    {
        var longAnswer = string.Join(" ", Enumerable.Repeat("In Clean Architecture we isolate domain entities from EF Core persistence infrastructure,", 40));
        var samples = new[]
        {
            "I don't know, however could we use an outbox worker?",
            "I'm not sure Monday works for me",
            "Hàm này bỏ qua khoảng trắng thừa",
            "Please skip.\n",
            "Password hashing uses PBKDF2-SHA256",
            longAnswer
        };

        var tasks = Enumerable.Range(0, 64)
            .Select(idx => Task.Run(() => FollowUpPromptBuilder.IsStudentRefusalOrBlank(samples[idx % samples.Length])))
            .ToArray();

        var results = await Task.WhenAll(tasks);
        results.Should().HaveCount(64);
        FollowUpPromptBuilder.IsStudentRefusalOrBlank(longAnswer).Should().BeFalse();
    }
}
