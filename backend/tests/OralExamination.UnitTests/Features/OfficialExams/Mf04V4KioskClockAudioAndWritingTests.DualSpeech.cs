using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.RoleplayAudio;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed partial class Mf04V4KioskClockAudioAndWritingTests
{
    [Theory]
    [InlineData(true, 2)]
    [InlineData(false, 4)]
    public async Task RoleplayDualSpeech_RetriesSameTextAndCreditsOnlyFailures(bool recovered, int seconds)
    {
        var fx = await SeedV4FixtureAsync(legacyTicket: false, configureBeforeSave: (slot, _, _, context) =>
        {
            context.CourseQuestionTypes.Local.Single(t => t.Id == slot.QuestionTypeId).ArchetypeCode = QuestionArchetype.AiRoleplay;
            slot.GradingMode = SlotGradingMode.TranscriptRubric;
            slot.HasFollowUp = true;
            slot.RoleplayRulesJson = """{"responseMode":"AUDIO_AND_TEXT"}""";
        });
        await using var db = fx.Db;
        const string device = "BYOD-ROLEPLAY-01";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(5), TimeSpan.Zero));
        const string prompt = "When do you need it?";
        var row = new ExamQuestionSubmission
        {
            TicketId = fx.Ticket.Id, ExamQuestionId = fx.Q2Writing.Id, RoleplayResponseMode = "AUDIO_AND_TEXT",
            GeneratedFollowUpPrompt = prompt, FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusGenerated
        };
        fx.Ticket.ExamDeadlineUtc = fx.StartUtc.AddMinutes(5);
        db.ExamQuestionSubmissions.Add(row);
        await db.SaveChangesAsync();
        var tts = new Mock<ITextToSpeechService>(MockBehavior.Strict);
        var calls = 0;
        tts.Setup(x => x.SynthesizeSpeechAsync(prompt, "en-US-JennyNeural", 1.0, It.IsAny<CancellationToken>()))
            .Returns(() =>
            {
                clock.Advance(TimeSpan.FromSeconds(2));
                if (++calls == 1 || !recovered) throw new TimeoutException();
                return Task.FromResult(new SpeechSynthesisResult([1], "audio/mpeg", "mock", "test", 1, false, false, ""));
            });
        var storage = new Mock<IStorageService>();
        storage.Setup(x => x.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), "audio/mpeg")).ReturnsAsync("ok");
        storage.Setup(x => x.OpenReadStreamAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => (Stream)new MemoryStream([1]));
        var handler = new RoleplayActionHandler(db, storage.Object, tts.Object, clock);
        var command = new RoleplayActionCommand(fx.Student.Id, fx.Ticket.Id, row.Id, RoleplayAction.Audio,
            device, login.Value.ActiveSessionToken);
        Assert.Equal(recovered, (await handler.Handle(command, default)).IsSuccess);
        Assert.Equal(recovered, (await handler.Handle(command, default)).IsSuccess);
        Assert.Equal(2, calls);
        Assert.Equal(seconds, row.FollowUpCompensatedSeconds);
        Assert.Equal(prompt, row.GeneratedFollowUpPrompt);
        var fallback = db.AuditLogs.Where(a => a.Action == "ROLEPLAY_TTS_FALLBACK").ToList();
        if (recovered) Assert.Empty(fallback);
        else Assert.DoesNotContain(prompt, Assert.Single(fallback).NewValues!);
    }
}
