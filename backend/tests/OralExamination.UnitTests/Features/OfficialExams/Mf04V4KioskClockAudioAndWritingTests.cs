using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Common;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.BatchCreateOfficialExamSessions;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSlot;
using OralExamination.Application.Features.OfficialExams.Commands.ConsumeSlotAudioPlay;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.CreateOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;
using OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.LogAntiCheatEvent;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.OfficialExams.Commands.RefreshTicketMediaUrls;
using OralExamination.Application.Features.OfficialExams.Commands.SaveWritingDraft;
using OralExamination.Application.Features.OfficialExams.Commands.SealOfficialExamAudio;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialExam;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialQuestionAnswer;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSubmissionStatus;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Application.Features.OfficialExams.Commands.RoleplayAudio;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed partial class Mf04V4KioskClockAudioAndWritingTests
{
    [Theory]
    [InlineData("AUDIO_ONLY")]
    [InlineData("AUDIO_AND_TEXT")]
    [InlineData("TEXT_ONLY")]
    public async Task Roleplay_PlaybackAndClosureRespectPinnedModeAndDevice(string mode)
    {
        var fx = await SeedV4FixtureAsync(legacyTicket: false, configureBeforeSave: (slot, _, _, db) =>
        {
            db.CourseQuestionTypes.Local.Single(t => t.Id == slot.QuestionTypeId).ArchetypeCode = QuestionArchetype.AiRoleplay;
            slot.GradingMode = SlotGradingMode.TranscriptRubric;
            slot.HasFollowUp = true;
            slot.RoleplayRulesJson = System.Text.Json.JsonSerializer.Serialize(new { responseMode = mode });
        });
        await using var db = fx.Db;
        const string device = "BYOD-ROLEPLAY-01";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        login.IsSuccess.Should().BeTrue(login.Error);
        var storage = new Mock<IStorageService>();
        var row = new ExamQuestionSubmission
        {
            TicketId = fx.Ticket.Id, ExamQuestionId = fx.Q2Writing.Id, RoleplayResponseMode = mode,
            GeneratedFollowUpPrompt = "When do you need it?", FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusGenerated,
            TranscriptWhisper = "My laptop is broken."
        };
        var key = $"official-exams/{fx.Ticket.Id:D}/roleplay/{row.Id:D}.mp3";
        row.GeneratedFollowUpAudioObjectKey = key;
        storage.Setup(x => x.OpenReadStreamAsync(key, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => (Stream)new MemoryStream([1, 2, 3]));
        db.ExamQuestionSubmissions.Add(row);
        await db.SaveChangesAsync();
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(5), TimeSpan.Zero));
        var kiosk = new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator(),
            new StubStorageService(), new KioskSecurityOptions { EnforceMinimumVersion = true, RequiredVersion = "  " });
        var query = new GetMyWorkstationTicketQuery(fx.Student.Id, "127.0.0.1", fx.StartUtc.AddSeconds(5),
            device, login.Value.ActiveSessionToken, "desktop-kiosk-4.1.0");
        var oldApp = await kiosk.Handle(query, default);
        oldApp.Error.Should().Contain("ROLEPLAY_CLIENT_REQUIRED");
        var current = await kiosk.Handle(query with { SupportsRoleplay = true }, default);
        current.IsSuccess.Should().BeTrue(current.Error);
        current.Value.RequiredKioskVersion.Should().Be("4.1.0");
        var question = current.Value.Questions!.Single(q => q.QuestionId == fx.Q2Writing.Id);
        question.RoleplayResponseMode.Should().Be(mode);
        question.MaxReRecordings.Should().Be(0);
        question.AllowRecordingPlayback.Should().BeFalse();
        var responseTurn = current.Value.FollowUps!.Single(x => x.SubmissionId == row.Id);
        responseTurn.TranscriptWhisper.Should().BeNull();
        responseTurn.GeneratedFollowUpPrompt.Should().Be(mode == "AUDIO_ONLY" ? null : row.GeneratedFollowUpPrompt);
        var handler = new RoleplayActionHandler(db, storage.Object, clock: clock);
        var command = new RoleplayActionCommand(fx.Student.Id, fx.Ticket.Id, row.Id, RoleplayAction.Audio,
            device, login.Value.ActiveSessionToken);
        (await handler.Handle(command with { SessionToken = "invalid" }, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(command with { ActorId = Guid.NewGuid() }, default)).IsSuccess.Should().BeFalse();
        var response = await handler.Handle(command, default);
        if (mode == "TEXT_ONLY")
        {
            response.IsSuccess.Should().BeFalse();
            storage.VerifyNoOtherCalls();
        }
        else
        {
            response.IsSuccess.Should().BeTrue(response.Error);
            response.Value.AudioBase64.Should().Be("AQID");
            var playing = command with { Action = RoleplayAction.Playing };
            var done = command with { Action = RoleplayAction.Completed };
            (await handler.Handle(done, default)).IsSuccess.Should().BeFalse();
            (await handler.Handle(playing, default)).IsSuccess.Should().BeTrue();
            (await handler.Handle(command, default)).IsSuccess.Should().BeFalse();
            // Approved recovery resets interrupted playback. Reconcile in order.
            row.RoleplayPlaybackState = "NOT_PLAYED";
            await db.SaveChangesAsync();
            (await handler.Handle(done, default)).IsSuccess.Should().BeFalse();
            (await handler.Handle(playing, default)).IsSuccess.Should().BeTrue();
            (await handler.Handle(done, default)).IsSuccess.Should().BeTrue();
            (await handler.Handle(done, default)).IsSuccess.Should().BeTrue();
            (await handler.Handle(playing, default)).IsSuccess.Should().BeFalse();
            (await handler.Handle(command, default)).IsSuccess.Should().BeFalse();
        }
        var close = command with { Action = RoleplayAction.Finish, TargetId = fx.Q2Writing.Id };
        (await handler.Handle(close with { TargetId = fx.Q1StimulusMulti.Id }, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(close, default)).Error.Should().Contain("ROLEPLAY_RECEIPTS_PENDING");
        fx.Ticket.FinishedRoleplayQuestionIds.Should().BeEmpty();
        (await db.GradingJobs.CountAsync()).Should().Be(0);
        row.GradingStatus = "transcribed";
        row.AudioObjectKey = "student.webm";
        row.AudioVerifiedAt = fx.StartUtc;
        row.AudioHashSha256 = ValidSha256Hex;
        row.RecordingFinalized = true;
        await db.SaveChangesAsync();
        (await handler.Handle(close, default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(close, default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(command, default)).IsSuccess.Should().BeFalse();
        fx.Ticket.FinishedRoleplayQuestionIds.Should().Equal(fx.Q2Writing.Id);
        var restored = await kiosk.Handle(query with { SupportsRoleplay = true }, default);
        restored.Value.Questions!.Single(q => q.QuestionId == fx.Q2Writing.Id).RoleplayFinished.Should().BeTrue();
        restored.Value.FollowUps!.Single(x => x.SubmissionId == row.Id).GeneratedFollowUpPrompt.Should().BeNull();
    }

    [Fact]
    public async Task WorkstationTicket_PreservesNamespaceAcrossReloads()
    {
        var fx = await SeedV4FixtureAsync(legacyTicket: false);
        await using var db = fx.Db;
        const string device = "BYOD-STORAGE-DEVICE-01";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        login.IsSuccess.Should().BeTrue(login.Error);
        var handler = new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator(), new StubStorageService());
        var query = new GetMyWorkstationTicketQuery(fx.Student.Id, "127.0.0.1", fx.StartUtc.AddSeconds(5),
            device, login.Value.ActiveSessionToken, "desktop-kiosk-4.1.0");
        var expected = $"{fx.Ticket.Id:D}_{fx.Ticket.ShiftId:D}";
        foreach (var _ in Enumerable.Range(0, 2))
        {
            var reloaded = await handler.Handle(query, default);
            reloaded.IsSuccess.Should().BeTrue(reloaded.Error);
            reloaded.Value.StorageNamespace.Should().Be(expected);
        }
    }

    [Theory]
    [InlineData(false, 0)]
    [InlineData(true, 0)]
    [InlineData(false, 1)]
    [InlineData(true, 2)]
    public async Task Roleplay_QueuesOnlySpeechThatArrivesAfterClosure(bool finishDuringUpload, int attempt)
    {
        var fx = await SeedV4FixtureAsync(legacyTicket: false, configureBeforeSave: (slot, _, _, db) =>
        {
            db.CourseQuestionTypes.Local.Single(t => t.Id == slot.QuestionTypeId).ArchetypeCode = QuestionArchetype.AiRoleplay;
            slot.GradingMode = SlotGradingMode.TranscriptRubric;
            slot.HasFollowUp = true;
            slot.RoleplayRulesJson = """{"responseMode":"AUDIO_ONLY"}""";
        });
        await using var db = fx.Db;
        const string device = "BYOD-SPEECH-TEST";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        login.IsSuccess.Should().BeTrue(login.Error);
        var row = new ExamQuestionSubmission
        {
            TicketId = fx.Ticket.Id, ExamQuestionId = fx.Q2Writing.Id, RoleplayResponseMode = "AUDIO_ONLY",
            TranscriptWhisper = "Hello", AudioVerifiedAt = fx.StartUtc, AudioHashSha256 = ValidSha256Hex
        };
        if (attempt > 0)
        {
            row.PendingRoleplayPrompt = "Hi!";
            row.RoleplayRetryAttempts = attempt - 1;
            row.FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusSkippedSystemError;
        }
        db.ExamQuestionSubmissions.Add(row);
        await db.SaveChangesAsync();
        var suffix = attempt == 0 ? "" : $"-retry-{attempt}";
        var key = $"official-exams/{fx.Ticket.Id:D}/roleplay/{row.Id:D}{suffix}.mp3";
        var dialogue = new Mock<IRoleplayDialogueService>();
        dialogue.Setup(x => x.ReplyAsync(It.IsAny<string>(), It.IsAny<IReadOnlyList<string>>(), "Hello",
            It.IsAny<CancellationToken>())).ReturnsAsync(new RoleplayReply("Hi!", false));
        var tts = new Mock<ITextToSpeechService>();
        tts.Setup(x => x.SynthesizeSpeechAsync("Hi!", It.IsAny<string>(), 1, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechSynthesisResult([1,2,3], "audio/mpeg", "fixture", "test", 1, false, false, ""));
        var storage = new Mock<IStorageService>();
        storage.Setup(x => x.UploadFileAsync(It.IsAny<Stream>(), key, "audio/mpeg")).Returns(async () =>
        {
            if (finishDuringUpload)
            {
                fx.Ticket.FinishedRoleplayQuestionIds = [fx.Q2Writing.Id];
                await db.SaveChangesAsync();
            }
            return key;
        });
        var handler = new GenerateOfficialExamFollowUpCommandHandler(db, storageService: storage.Object,
            dialogue: dialogue.Object, tts: tts.Object);
        var response = await handler.Handle(new GenerateOfficialExamFollowUpCommand(fx.Student.Id,
            fx.Ticket.Id, row.Id, device, login.Value.ActiveSessionToken, RetryAttempt: attempt), default);
        dialogue.Invocations.Should().HaveCount(attempt == 0 ? 1 : 0);
        storage.Verify(x => x.UploadFileAsync(It.IsAny<Stream>(), key, "audio/mpeg"), Times.Once);
        response.IsSuccess.Should().Be(!finishDuringUpload);
        row.GeneratedFollowUpAudioObjectKey.Should().Be(finishDuringUpload ? null : key);
        (await db.PendingRecordingDeletions.CountAsync(p => p.ObjectKey == key)).Should().Be(finishDuringUpload ? 1 : 0);
    }

    [Fact]
    public async Task Roleplay_RetryOrdinalsAreBoundToTheFailedTurn()
    {
        var fx = await SeedV4FixtureAsync(legacyTicket: false, configureBeforeSave: (slot, _, _, db) =>
        {
            db.CourseQuestionTypes.Local.Single(t => t.Id == slot.QuestionTypeId).ArchetypeCode = QuestionArchetype.AiRoleplay;
            slot.GradingMode = SlotGradingMode.TranscriptRubric;
            slot.HasFollowUp = true;
            slot.RoleplayRulesJson = """{"responseMode":"TEXT_ONLY"}""";
        });
        await using var db = fx.Db;
        const string device = "BYOD-SPEECH-TEST";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        login.IsSuccess.Should().BeTrue(login.Error);
        var row = new ExamQuestionSubmission
        {
            TicketId = fx.Ticket.Id, ExamQuestionId = fx.Q2Writing.Id, RoleplayResponseMode = "TEXT_ONLY",
            TranscriptWhisper = "Hello", AudioVerifiedAt = fx.StartUtc, AudioHashSha256 = ValidSha256Hex
        };
        db.ExamQuestionSubmissions.Add(row);
        await db.SaveChangesAsync();
        var dialogue = new Mock<IRoleplayDialogueService>();
        dialogue.Setup(x => x.ReplyAsync(It.IsAny<string>(), It.IsAny<IReadOnlyList<string>>(), "Hello",
            It.IsAny<CancellationToken>())).ThrowsAsync(new TimeoutException());
        var handler = new GenerateOfficialExamFollowUpCommandHandler(db, dialogue: dialogue.Object);
        var command = new GenerateOfficialExamFollowUpCommand(fx.Student.Id, fx.Ticket.Id, row.Id, device, login.Value.ActiveSessionToken);
        (await handler.Handle(command with { RetryAttempt = 1 }, default)).IsSuccess.Should().BeFalse();
        foreach (var attempt in new[] { 0, 1, 2 })
        {
            var request = command with { RetryAttempt = attempt };
            var failed = await handler.Handle(request, default);
            failed.IsSuccess.Should().BeTrue(failed.Error);
            failed.Value.RetryAttempts.Should().Be(attempt);
            var calls = dialogue.Invocations.Count;
            calls.Should().BeGreaterThan(0);
            (await handler.Handle(request, default)).Value.RetryAttempts.Should().Be(attempt);
            dialogue.Invocations.Should().HaveCount(calls);
        }
        (await handler.Handle(command with { RetryAttempt = 3 }, default)).IsSuccess.Should().BeFalse();
        row.RoleplayRetryAttempts.Should().Be(2);
        row.GeneratedFollowUpPrompt.Should().BeNull();
    }

    [Fact]
    public async Task Roleplay_SixthFollowUpGeneratesOnceAndPreservesReceiptChain()
    {
        var fx = await SeedV4FixtureAsync(legacyTicket: false, configureBeforeSave: (slot, _, _, db) =>
        {
            db.CourseQuestionTypes.Local.Single(t => t.Id == slot.QuestionTypeId).ArchetypeCode = QuestionArchetype.AiRoleplay;
            slot.GradingMode = SlotGradingMode.TranscriptRubric;
            slot.HasFollowUp = true;
            slot.RoleplayRulesJson = """{"responseMode":"TEXT_ONLY"}""";
        });
        await using var db = fx.Db;
        const string device = "BYOD-ROLEPLAY-06";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        login.IsSuccess.Should().BeTrue(login.Error);
        var turns = new List<ExamQuestionSubmission>();
        for (int i = 0; i <= 6; i++)
            turns.Add(new ExamQuestionSubmission
            {
                TicketId = fx.Ticket.Id, ExamQuestionId = fx.Q2Writing.Id, RoleplayResponseMode = "TEXT_ONLY",
                IsFollowUp = i > 0, FollowUpIndex = i, ParentSubmissionId = turns.LastOrDefault()?.Id,
                FollowUpPrompt = turns.LastOrDefault()?.GeneratedFollowUpPrompt,
                GeneratedFollowUpPrompt = i < 6 ? $"Reply {i}" : null,
                TranscriptWhisper = $"Student {i}", AudioVerifiedAt = fx.StartUtc, AudioHashSha256 = ValidSha256Hex
            });
        db.ExamQuestionSubmissions.AddRange(turns);
        await db.SaveChangesAsync();
        var dialogue = new Mock<IRoleplayDialogueService>();
        dialogue.Setup(x => x.ReplyAsync(It.IsAny<string>(), It.Is<IReadOnlyList<string>>(lines => lines.Count == 12),
            "Student 6", It.IsAny<CancellationToken>())).ReturnsAsync(new RoleplayReply("Thank you.", false));
        var handler = new GenerateOfficialExamFollowUpCommandHandler(db, dialogue: dialogue.Object);
        var request = new GenerateOfficialExamFollowUpCommand(fx.Student.Id, fx.Ticket.Id, turns[^1].Id,
            device, login.Value.ActiveSessionToken);
        for (int i = 0; i < 2; i++)
        {
            var response = await handler.Handle(request, default);
            response.IsSuccess.Should().BeTrue(response.Error);
            response.Value.FollowUpPrompt.Should().Be("Thank you.");
            response.Value.FollowUpIndex.Should().Be(7);
        }
        dialogue.Invocations.Should().HaveCount(1);
        (await handler.Handle(request with { SubmissionId = turns[0].Id }, default)).IsSuccess.Should().BeFalse();
        foreach (var (question, item) in new (Guid, Guid?)[]
        {
            (fx.Q1StimulusMulti.Id, fx.Q1Item1.Id), (fx.Q1StimulusMulti.Id, fx.Q1Item2.Id),
            (fx.Q3OralStandard.Id, null), (fx.Q4ContextOral.Id, null)
        })
            db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
            {
                TicketId = fx.Ticket.Id, ExamQuestionId = question, QuestionItemId = item, RecordingCount = 0
            });
        fx.Ticket.Status = ExamTicketStatus.Submitted;
        fx.Ticket.SubmittedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        var status = await new GetOfficialExamSubmissionStatusQueryHandler(db)
            .Handle(new GetOfficialExamSubmissionStatusQuery(fx.Student.Id, fx.Ticket.Id), default);
        status.Value.RequiredAnswers.Should().NotBeNull();
        status.Value.TotalSubmissions.Should().Be(11);
        status.Value.TotalSubmissions.Should().Be(status.Value.RequiredAnswers!.Count(x => x.SubmissionId.HasValue));
        status.Value.RequiredAnswers!.Where(x => x.QuestionId == fx.Q2Writing.Id)
            .Should().HaveCount(7).And.OnlyContain(x => x.State == "RECEIVED");
    }

    private const string ValidSha256Hex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    private sealed class MutableTimeProvider(DateTimeOffset initialUtc) : TimeProvider
    {
        private DateTimeOffset _now = initialUtc;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Set(DateTimeOffset value) => _now = value;
        public void Advance(TimeSpan delta) => _now = _now.Add(delta);
    }

    private sealed class StubStorageService(TimeProvider? clock = null) : IStorageService
    {
        private readonly TimeProvider _clock = clock ?? TimeProvider.System;
        public int DownloadPresignCalls { get; private set; }
        public int UploadPresignCalls { get; private set; }
        public int MetadataCalls { get; private set; }
        public int ShaVerifyCalls { get; private set; }
        public TimeSpan? LastDownloadExpiresIn { get; private set; }
        public HashSet<string> ValidKeys { get; } = new(StringComparer.Ordinal);

        public Task<string> UploadFileAsync(Stream fileStream, string objectKey, string contentType) =>
            Task.FromResult(objectKey);

        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(
            string objectKey,
            string contentType,
            TimeSpan expiresIn,
            CancellationToken cancellationToken = default)
        {
            UploadPresignCalls++;
            ValidKeys.Add(objectKey);
            return Task.FromResult(new StoragePresignedUploadResult(
                $"https://r2.private.example/upload/{objectKey}",
                objectKey,
                _clock.GetUtcNow().UtcDateTime.Add(expiresIn),
                new Dictionary<string, string> { ["Content-Type"] = contentType }));
        }

        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(
            string objectKey,
            TimeSpan expiresIn,
            CancellationToken cancellationToken = default)
        {
            DownloadPresignCalls++;
            LastDownloadExpiresIn = expiresIn;
            return Task.FromResult(new StoragePresignedDownloadResult(
                $"https://r2.private.example/download/{objectKey}?ttl={(int)expiresIn.TotalSeconds}",
                objectKey,
                _clock.GetUtcNow().UtcDateTime.Add(expiresIn)));
        }

        public Task<StorageObjectMetadata?> GetObjectMetadataAsync(
            string objectKey,
            CancellationToken cancellationToken = default)
        {
            MetadataCalls++;
            if (ValidKeys.Count > 0 && !ValidKeys.Contains(objectKey))
            {
                return Task.FromResult<StorageObjectMetadata?>(null);
            }

            return Task.FromResult<StorageObjectMetadata?>(new StorageObjectMetadata(
                objectKey,
                1024,
                "audio/webm",
                "etag-1",
                _clock.GetUtcNow().UtcDateTime));
        }

        public Task<bool> ObjectExistsAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult(ValidKeys.Count == 0 || ValidKeys.Contains(objectKey));

        public Task<bool> VerifySha256Async(string objectKey, string expectedSha256Hex, CancellationToken cancellationToken = default)
        {
            ShaVerifyCalls++;
            return Task.FromResult(string.Equals(expectedSha256Hex, ValidSha256Hex, StringComparison.OrdinalIgnoreCase));
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SessionRecovery_OnlyOfficerCanDecide_ExactlyOnceAcrossShiftEnd(bool allow)
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: false);
        await using var db = fx.Db;
        const string device = "device-recovery-000001";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(10), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);
        var ticket = await db.StudentExamTickets.Include(t => t.Shift).SingleAsync(t => t.Id == fx.Ticket.Id);
        ticket.ResumeState = "HOLD";
        ticket.LastSyncAt = fx.StartUtc.AddSeconds(10);
        var deadline = fx.StartUtc.AddSeconds(45);
        var fixedShiftEnd = fx.StartUtc.AddSeconds(180);
        ticket.ExamDeadlineUtc = deadline;
        ticket.Shift.EndTime = fixedShiftEnd;
        db.AuditLogs.Add(RecoveryEvidenceFixture.Fault(ticket, clock.GetUtcNow().UtcDateTime));
        await db.SaveChangesAsync();
        var incident = new IncidentReport(Guid.NewGuid(), "SESSION_INTERRUPTED", clock.GetUtcNow());
        var report = new RecoveryRequest(fx.Student.Id, ticket.Id, new SyncReport(0, incident),
            DeviceId: device, SessionToken: login.Value.ActiveSessionToken);
        (await handler.Handle(report, default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(report, default)).IsSuccess.Should().BeTrue();
        (await db.ExamRecoveryIncidents.CountAsync()).Should().Be(1);
        var resume = report with { ResumeId = incident.Id, Report = new SyncReport(0) };
        (await handler.Handle(resume, default)).IsSuccess.Should().BeFalse();
        var forward = new RecoveryRequest(fx.Shift.ProctorUserId!.Value, incident.Id, Decision: new("FORWARD", "Witnessed"));
        var decide = forward with { ActorId = fx.Officer.Id, Decision = new(allow ? "APPROVE_RESUME" : "DENY_RESUME", "Reviewed") };
        (await handler.Handle(decide, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(forward, default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(decide with { ActorId = forward.ActorId }, default)).IsSuccess.Should().BeFalse();
        clock.Advance(TimeSpan.FromSeconds(50));
        (await handler.Handle(decide, default)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromSeconds(10));
        (await handler.Handle(resume, default)).IsSuccess.Should().Be(allow);
        clock.Advance(TimeSpan.FromSeconds(5));
        (await handler.Handle(resume, default)).IsSuccess.Should().Be(allow);
        ticket.ResumeState.Should().Be(allow ? "ACTIVE" : "BLOCKED");
        ticket.CompensatedSeconds.Should().Be(allow ? 60 : 0);
        TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift).Should().Be(deadline.AddSeconds(allow ? 60 : 0));
        ticket.Shift.EndTime.Should().Be(fixedShiftEnd);
    }

    [Fact]
    public void PassageCloze_RequiresHintsToMatchTheWordsAcrossAllPassages()
    {
        var slot = new ExamStructureSlot {
            ItemGroupsJson = SlotPresentationRules.Serialize(new[] { new ItemGroupRule("CLOZE", "Words", 2, 1, 2) })
        };
        var items = new[] { "customs", "respect" }.Select((word, i) => new ExamQuestionItem {
            OrderIndex = i + 1, PromptText = word, ExpectedAnswer = word, InternalWeight = 1
        }).ToArray();
        SlotPresentationRules.CheckQuestion(slot, null, items, "Learn [1:cus____].\n\nShow [2:re_____].").Should().BeNull();
        SlotPresentationRules.CheckQuestion(slot, null, items, "[1:cus____] [2:re_____].").Should().NotBeNull();
        SlotPresentationRules.CheckQuestion(slot, null, items, "[1:cus____]\n\n[2:xx_____]").Should().NotBeNull();
    }

    [Theory]
    [InlineData("RECORDING_INTERRUPTED")]
    [InlineData("RECORDING_REFUND")]
    public async Task Recovery_BindsDeviceAndRoom_RejectsRetiredRecordingReports(string kind)
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: false);
        await using var db = fx.Db;
        const string device = "device-recovery-000001";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(10), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);
        var incident = new IncidentReport(Guid.NewGuid(), kind, clock.GetUtcNow(),
            fx.Q1StimulusMulti.Id, fx.Q1Item1.Id, "capture-1");
        var report = new RecoveryRequest(fx.Student.Id, fx.Ticket.Id, new SyncReport(1, incident),
            DeviceId: device, SessionToken: login.Value.ActiveSessionToken);
        (await handler.Handle(report with { DeviceId = "other-device-000003" }, default)).Error.Should().Be("FORBIDDEN");
        var first = await handler.Handle(report, default);
        first.Error.Should().Be("INVALID_INCIDENT");
        (await db.ExamRecoveryIncidents.AnyAsync()).Should().BeFalse();
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task M4Roleplay_ServerTimeoutWaitsForEvidenceAndNeverQueuesTwice(bool verified)
    {
        var fx = await SeedV4FixtureAsync(legacyTicket: false);
        await using var db = fx.Db;
        var root = new ExamQuestionSubmission
        {
            TicketId = fx.Ticket.Id, ExamQuestionId = fx.Q2Writing.Id, RoleplayResponseMode = "TEXT_ONLY",
            GradingStatus = "transcribed", RecordingFinalized = true, AudioObjectKey = "last.webm", AudioHashSha256 = ValidSha256Hex,
            AudioVerifiedAt = verified ? fx.StartUtc : null, SubmittedAt = fx.StartUtc
        };
        db.ExamQuestionSubmissions.Add(root);
        await db.SaveChangesAsync();
        for (int i = 0; i < 2; i++)
        {
            await TicketSectionClockHelper.FinalizeOnShiftCloseAsync(db, fx.Ticket, null, fx.Shift.EndTime, default);
            await db.SaveChangesAsync();
        }
        (await db.GradingJobs.CountAsync(j => j.SubmissionId == root.Id)).Should().Be(verified ? 1 : 0);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task M3Roleplay_CannotLeaveUntilExplicitFinish(bool submit)
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: false, sec2StrictTimers: false, legacyTicket: false,
            shiftEndOffsetMinutes: 5, configureBeforeSave: (slot, _, _, db) =>
            {
                db.CourseQuestionTypes.Local.Single(t => t.Id == slot.QuestionTypeId).ArchetypeCode = QuestionArchetype.AiRoleplay;
                slot.GradingMode = SlotGradingMode.TranscriptRubric;
                slot.HasFollowUp = true;
                slot.RoleplayRulesJson = """{"responseMode":"TEXT_ONLY"}""";
            });
        await using var db = fx.Db;
        var ticket = fx.Ticket;
        var q = fx.Q2Writing.Id;
        const string device = "BYOD-ROLEPLAY-01";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        var token = login.Value.ActiveSessionToken!;
        ticket.ResumeState = "ACTIVE";
        var root = Guid.NewGuid();
        var parent = Guid.NewGuid();
        for (int index = 0; index <= 1; index++)
            db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
            {
                Id = index == 0 ? root : parent, TicketId = ticket.Id, ExamQuestionId = q, RoleplayResponseMode = "TEXT_ONLY",
                FollowUpIndex = index, IsFollowUp = index != 0, ParentSubmissionId = index == 0 ? null : root,
                FollowUpPrompt = index == 0 ? null : "Q1", GeneratedFollowUpPrompt = "Q" + (index + 1),
                FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusGenerated, SubmittedAt = fx.StartUtc.AddSeconds(index + 1),
                AudioVerifiedAt = fx.StartUtc, AudioHashSha256 = ValidSha256Hex, RecordingFinalized = true, AudioObjectKey = "turn.webm"
            });
        await db.SaveChangesAsync();
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc));
        clock.Set(new DateTimeOffset(fx.StartUtc.AddSeconds(10)));
        var next = new CompleteTicketSectionCommand(fx.Student.Id, ticket.Id, fx.Section1.Id,
            SectionCompletionReason.ManualNext, true, device, token);
        var complete = new CompleteTicketSectionCommandHandler(db, clock);
        if (submit)
        {
            var finish = new SubmitOfficialExamCommand(fx.Student.Id, ticket.Id, "127.0.0.1", null, device, token, FinalizePerTurn: true);
            (await new SubmitOfficialExamCommandHandler(db, clock).Handle(finish, default)).Error.Should().Contain("ROLEPLAY_IN_PROGRESS");
        }
        else (await complete.Handle(next, default)).Error.Should().Contain("ROLEPLAY_IN_PROGRESS");
        var action = new RoleplayActionCommand(fx.Student.Id, ticket.Id, q, RoleplayAction.Finish, device, token);
        var handler = new RoleplayActionHandler(db, new StubStorageService(clock), clock: clock);
        var missing = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(), TicketId = ticket.Id, Kind = "UPLOAD_PENDING", QuestionId = q,
            CaptureId = "2:" + ValidSha256Hex, Status = "OPEN"
        };
        db.ExamRecoveryIncidents.Add(missing);
        await db.SaveChangesAsync();
        (await handler.Handle(action, default)).Error.Should().Contain("ROLEPLAY_RECEIPTS_PENDING");
        (await db.GradingJobs.AnyAsync()).Should().BeFalse();
        missing.Status = "RESOLVED";
        missing.ConsumedAt = fx.StartUtc;
        await db.SaveChangesAsync();
        for (int i = 0; i < 2; i++) (await handler.Handle(action, default)).IsSuccess.Should().BeTrue();
        ticket.FinishedRoleplayQuestionIds.Should().ContainSingle();
        var job = await db.GradingJobs.SingleAsync();
        job.SubmissionId.Should().Be(root);
        job.WaitForSectionStateId.Should().BeNull();
        job.NextAttemptAt.Should().Be(clock.GetUtcNow().UtcDateTime);
        ticket.SubmittedAt.Should().BeNull();
        var moved = await complete.Handle(next, default);
        moved.IsSuccess.Should().BeTrue(moved.Error);
    }

    [Theory]
    [InlineData(5)]
    [InlineData(120)]
    [InlineData(121)]
    public async Task M2Roleplay_SealedThirdTurnBindsParentAndReplaysOnce(int delay)
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: false, sec2StrictTimers: false, legacyTicket: false,
            shiftEndOffsetMinutes: 5, configureBeforeSave: (slot, _, _, db) =>
            {
                db.CourseQuestionTypes.Local.Single(t => t.Id == slot.QuestionTypeId).ArchetypeCode = QuestionArchetype.AiRoleplay;
                slot.GradingMode = SlotGradingMode.TranscriptRubric;
                slot.HasFollowUp = true;
                slot.RoleplayRulesJson = """{"responseMode":"TEXT_ONLY"}""";
            });
        await using var db = fx.Db;
        var ticket = fx.Ticket;
        var q = fx.Q2Writing.Id;
        const string device = "BYOD-ROLEPLAY-01";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        var token = login.Value.ActiveSessionToken!;
        ticket.ResumeState = "ACTIVE";
        var root = Guid.NewGuid();
        var parent = Guid.NewGuid();
        for (int index = 0; index <= 1; index++)
            db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
            {
                Id = index == 0 ? root : parent, TicketId = ticket.Id, ExamQuestionId = q, RoleplayResponseMode = "TEXT_ONLY",
                FollowUpIndex = index, IsFollowUp = index != 0, ParentSubmissionId = index == 0 ? null : root,
                FollowUpPrompt = index == 0 ? null : "Q1", GeneratedFollowUpPrompt = "Q" + (index + 1),
                FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusGenerated, SubmittedAt = fx.StartUtc.AddSeconds(index + 1),
                AudioVerifiedAt = fx.StartUtc, AudioHashSha256 = ValidSha256Hex, RecordingFinalized = true, AudioObjectKey = "turn.webm"
            });
        await db.SaveChangesAsync();
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc));
        using var signer = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
        var key = Convert.ToBase64String(signer.ExportSubjectPublicKeyInfo());
        var report = new RecoveryRequest(fx.Student.Id, ticket.Id, new SyncReport(1, SealKey: key), DeviceId: device, SessionToken: token);
        (await new RecoveryHandler(db, clock).Handle(report, default)).IsSuccess.Should().BeTrue();
        OfflineSeal Sign(int elapsed)
        {
            var payload = $"{ticket.Id}|{q}|-|{ValidSha256Hex}|{elapsed}|2|{parent}";
            var signature = signer.SignData(System.Text.Encoding.UTF8.GetBytes(payload), System.Security.Cryptography.HashAlgorithmName.SHA256);
            return new OfflineSeal(key, elapsed, Convert.ToBase64String(signature), 2, parent);
        }
        var seal = Sign(299999);
        var now = fx.Shift.EndTime.AddSeconds(delay);
        clock.Set(new DateTimeOffset(now));
        ticket.ResumeState = "SEALED_SYNC";
        await db.SaveChangesAsync();
        var storage = new StubStorageService(clock);
        var config = new Microsoft.Extensions.Configuration.ConfigurationManager();
        config["Security:RecordingLeaseKey"] = Guid.NewGuid().ToString("N");
        var protector = new OralExamination.Infrastructure.Authentication.AesGcmOfficialExamRecordingLeaseProtector(config);
        var auth = new CreateQuestionAudioUploadAuthorizationCommandHandler(db, storage, protector, clock: clock);
        var req = new CreateQuestionAudioUploadAuthorizationCommand(fx.Student.Id, ticket.Id, q, 2,
            Convert.ToBase64String(Convert.FromHexString(ValidSha256Hex)), device, token, now, Seal: seal);
        foreach (var invalid in new[] { req with { Seal = Sign(300001) }, req with { Seal = null },
            req with { FollowUpIndex = 1 }, req with { Seal = seal with { ParentSubmissionId = root } },
            req with { ExpectedSha256Base64 = Convert.ToBase64String(new byte[32]) }, req with { KioskSessionToken = "expired" } })
            (await auth.Handle(invalid, default)).IsSuccess.Should().BeFalse();
        var grant = await auth.Handle(req, default);
        grant.IsSuccess.Should().Be(delay <= 120, grant.Error ?? "window");
        if (delay > 120) return;
        var handler = new SubmitOfficialQuestionAnswerCommandHandler(db, storage, clock, protector);
        var submit = new SubmitOfficialQuestionAnswerCommand(fx.Student.Id, ticket.Id, q, 2, parent,
            grant.Value.ObjectKey, ValidSha256Hex, null, "", null, 3, false, device, token,
            RecordingLeaseToken: grant.Value.RecordingLeaseToken, Seal: seal);
        (await handler.Handle(submit with { ParentSubmissionId = root }, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(submit with { KioskSessionToken = "expired" }, default)).IsSuccess.Should().BeFalse();
        var result = await handler.Handle(submit, default);
        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.CanRequestFollowUp.Should().BeFalse();
        var replay = await handler.Handle(submit, default);
        replay.IsSuccess.Should().BeTrue(replay.Error);
        replay.Value.SubmissionId.Should().Be(result.Value.SubmissionId);
        replay.Value.CanRequestFollowUp.Should().BeFalse();
        (await db.GradingJobs.SingleAsync()).SubmissionId.Should().Be(root);
        var query = new GetOfficialExamTicketStateQuery(fx.Student.Id, ticket.Id, device, token);
        var stateHandler = new GetOfficialExamTicketStateQueryHandler(db, clock: clock);
        var state = await stateHandler.Handle(query, default);
        state.IsSuccess.Should().BeTrue(state.Error);
        var receipt = state.Value.FollowUps!.Single(x => x.SubmissionId == result.Value.SubmissionId);
        receipt.ParentSubmissionId.Should().Be(parent);
        receipt.AudioHashSha256.Should().Be(ValidSha256Hex);
        state.Value.FollowUps!.Should().OnlyContain(x => x.AudioObjectKey == null && x.TranscriptWhisper == null
            && x.FollowUpPrompt == null && x.GeneratedFollowUpPrompt == null);
        var anonymous = await stateHandler.Handle(query with { KioskSessionToken = null }, default);
        if (anonymous.IsSuccess) anonymous.Value.FollowUps.Should().BeNullOrEmpty();
        (await handler.Handle(submit with { ParentSubmissionId = root }, default)).IsSuccess.Should().BeFalse();
        (await db.ExamQuestionSubmissions.CountAsync()).Should().Be(3);
    }

    [Theory]
    [InlineData(5, 240, true, true)]
    [InlineData(120, 240, true, true)]
    [InlineData(121, 240, true, false)]
    [InlineData(5, 301, true, false)]
    [InlineData(5, 240, false, false)]
    [InlineData(6, 240, true, true, true)]
    [InlineData(1, 240, false, false, true)]
    public async Task M1Writing_SealedRevisionSurvivesTimeout(int delay, int capture, bool signed,
        bool accepted, bool midShift = false)
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: false, sec2StrictTimers: false,
            shiftEndOffsetMinutes: midShift ? 60 : 5, legacyTicket: false);
        await using var db = fx.Db;
        var ticket = fx.Ticket;
        const string device = "device-recovery-000002";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        var token = login.Value.ActiveSessionToken!;
        ticket.ResumeState = "ACTIVE";
        await db.SaveChangesAsync();
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc));
        using var signer = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
        var key = Convert.ToBase64String(signer.ExportSubjectPublicKeyInfo());
        var report = new RecoveryRequest(fx.Student.Id, ticket.Id, new SyncReport(1, SealKey: key), DeviceId: device, SessionToken: token);
        (await new RecoveryHandler(db, clock).Handle(report, default)).IsSuccess.Should().BeTrue();
        var old = string.Join(" ", Enumerable.Repeat("old", 120));
        var text = string.Join(" ", Enumerable.Repeat("final", 200));
        var save = new SaveWritingDraftCommandHandler(db, clock);
        var draft = new SaveWritingDraftCommand(fx.Student.Id, ticket.Id, fx.Q2Writing.Id, null, old, 1, 0, null, device, token);
        var saved = await save.Handle(draft, default);
        saved.IsSuccess.Should().BeTrue(saved.Error);
        var hash = RecoveryGate.WritingHash(text);
        var payload = $"{ticket.Id}|{fx.Q2Writing.Id}|-|{hash}|{capture * 1000}";
        var signature = signer.SignData(System.Text.Encoding.UTF8.GetBytes(payload), System.Security.Cryptography.HashAlgorithmName.SHA256);
        var seal = new OfflineSeal(key, capture * 1000, Convert.ToBase64String(signature));
        clock.Set(new DateTimeOffset(fx.StartUtc.AddSeconds(300 + delay)));
        if (delay == 120)
        {
            var worker = new OralExamination.Application.Features.OfficialExams.Commands.CloseDueOfficialShifts.CloseDueOfficialShiftsCommandHandler(db, clock);
            (await worker.Handle(new(), default)).Should().Be(0);
        }
        await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(db, ticket, fx.Shift, clock.GetUtcNow().UtcDateTime, default);
        var row = await db.ExamQuestionSubmissions.SingleAsync();
        row.GradingStatus.Should().Be("draft");
        (await save.Handle(draft with { WrittenAnswerText = "after deadline", DraftVersion = 2 }, default)).IsSuccess.Should().BeFalse();
        var request = new SubmitOfficialQuestionAnswerCommand(fx.Student.Id, ticket.Id, fx.Q2Writing.Id, 0, null,
            null, null, null, null, null, 240, false, device, token, WrittenAnswerText: text, DraftVersion: 2, Seal: signed ? seal : null);
        var handler = new SubmitOfficialQuestionAnswerCommandHandler(db, new StubStorageService(clock), clock);
        (await handler.Handle(request with { WrittenAnswerText = "changed after signing" }, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(request with { DraftVersion = 1 }, default)).IsSuccess.Should().BeFalse();
        var result = await handler.Handle(request, default);
        result.IsSuccess.Should().Be(accepted, result.Error ?? "seal verification");
        if (accepted)
        {
            var replay = await handler.Handle(request, default);
            replay.IsSuccess.Should().BeTrue(replay.Error);
            replay.Value.SubmissionId.Should().Be(row.Id);
            replay.Value.WritingSha256.Should().Be(hash);
            result.Value.WritingSha256.Should().Be(hash);
            (await handler.Handle(request with { WrittenAnswerText = old, DraftVersion = 3 }, default)).IsSuccess.Should().BeFalse();
        }
        row.WrittenAnswerText.Should().Be(accepted ? text : old);
        row.DraftVersion.Should().Be(accepted ? 2 : 1);
        (await db.GradingJobs.CountAsync()).Should().Be(accepted ? 1 : 0);
    }

    [Fact]
    public async Task Recovery_GraceCanOnlyFinalizeExactSavedWritingWithin120Seconds()
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: false, sec2StrictTimers: false);
        await using var db = fx.Db;
        var ticket = fx.Ticket;
        ticket.Shift = fx.Shift;
        var deadline = fx.StartUtc.AddMinutes(1);
        ticket.ExamDeadlineUtc = deadline;
        ticket.LastSyncAt = fx.StartUtc;
        var saved = new ExamQuestionSubmission
        {
            GradingStatus = "draft", DraftVersion = 3, WrittenAnswerText = "confirmed",
            SubmittedAt = deadline.AddSeconds(-1)
        };
        bool Can(string text, int revision, int seconds) =>
            RecoveryGate.CanFinalizeSavedDraft(ticket, saved, text, revision, null, null, deadline.AddSeconds(seconds));
        bool CanAtShiftEnd(string text, int revision, int seconds) =>
            RecoveryGate.CanFinalizeSavedDraft(ticket, saved, text, revision, null, null, fx.Shift.EndTime.AddSeconds(seconds));
        Can("confirmed", 3, 120).Should().BeTrue();
        Can("confirmed", 3, 180).Should().BeTrue("Gói 3 (03-B): mid-shift saved draft finalization succeeds before Shift.EndTime + 120s");
        CanAtShiftEnd("confirmed", 3, 120).Should().BeTrue();
        CanAtShiftEnd("confirmed", 3, 121).Should().BeFalse("Gói 3 (04-A): hard cutoff at Shift.EndTime + 120s");
        Can("changed", 4, 60).Should().BeFalse();
        Can("confirmed", 2, 60).Should().BeFalse();
        saved.SubmittedAt = deadline.AddSeconds(1);
        Can("confirmed", 4, 60).Should().BeFalse();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Recovery_TimeoutWaitsForDelivery_OnlyApprovedWritingHashCanBeSubmitted(bool cleared)
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: false, sec2StrictTimers: false);
        await using var db = fx.Db;
        const string device = "device-recovery-000002";
        var login = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        var token = login.Value.ActiveSessionToken!;
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(10), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);
        var report = new RecoveryRequest(fx.Student.Id, fx.Ticket.Id, new SyncReport(1), DeviceId: device, SessionToken: token);
        (await handler.Handle(report, default)).IsSuccess.Should().BeTrue();
        var ticket = await db.StudentExamTickets.SingleAsync(t => t.Id == fx.Ticket.Id);
        var finish = new SubmitOfficialExamCommand(fx.Student.Id, ticket.Id, "127.0.0.1", null, device, token, FinalizePerTurn: true);
        (await new SubmitOfficialExamCommandHandler(db).Handle(finish, default)).Error.Should().Contain("PENDING_ANSWER_SYNC");
        var premature = new IncidentReport(Guid.NewGuid(), "SYNC_TIMEOUT", clock.GetUtcNow(),
            fx.Q2Writing.Id, null, RecoveryGate.WritingHash("early"));
        (await handler.Handle(report with { Report = new SyncReport(1, premature) }, default))
            .Error.Should().Be("SYNC_WINDOW_ACTIVE");
        clock.Set(new DateTimeOffset(ticket.ExamDeadlineUtc!.Value.AddSeconds(125), TimeSpan.Zero));
        var result = await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(db, ticket, fx.Shift,
            clock.GetUtcNow().UtcDateTime, default);
        result.AutoSubmittedOnTimeout.Should().BeFalse();
        ticket.Status.Should().Be(ExamTicketStatus.InProgress);
        var text = cleared ? string.Empty : "My sealed essay";
        var incident = new IncidentReport(Guid.NewGuid(), "SYNC_TIMEOUT", clock.GetUtcNow(),
            fx.Q2Writing.Id, null, RecoveryGate.WritingHash(text));
        (await handler.Handle(report with { Report = new SyncReport(1, incident) }, default)).IsSuccess.Should().BeTrue();
        var decision = new RecoveryRequest(fx.Shift.ProctorUserId!.Value, incident.Id,
            Decision: new RecoveryDecision("ALLOW_LATE", "Verified local receipt"));
        (await handler.Handle(decision, default)).Error.Should().Be("FORBIDDEN");
        (await handler.Handle(decision with { ActorId = fx.Officer.Id }, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(decision with { Decision = new("FORWARD", "Witnessed at seat") }, default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(decision with { ActorId = fx.Officer.Id }, default)).IsSuccess.Should().BeTrue();
        var submit = new SubmitOfficialQuestionAnswerCommandHandler(db, new StubStorageService(clock), clock);
        var request = new SubmitOfficialQuestionAnswerCommand(fx.Student.Id, ticket.Id, fx.Q2Writing.Id, 0, null,
            null, null, null, null, null, 40, false, device, token, QuestionItemId: null, WrittenAnswerText: text, DraftVersion: 2);
        (await submit.Handle(request with { WrittenAnswerText = "Different" }, default)).IsSuccess.Should().BeFalse();
        if (cleared)
        {
            var drafts = new SaveWritingDraftCommandHandler(db, clock);
            var erase = new SaveWritingDraftCommand(fx.Student.Id, ticket.Id, fx.Q2Writing.Id, null,
                string.Empty, 2, 40, null, device, token);
            (await drafts.Handle(erase with { WrittenAnswerText = "Changed" }, default)).IsSuccess.Should().BeFalse();
            var deleted = await drafts.Handle(erase, default);
            deleted.IsSuccess.Should().BeTrue(deleted.Error);
        }
        else
        {
            var sent = await submit.Handle(request, default);
            sent.IsSuccess.Should().BeTrue(sent.Error);
        }
        (await db.ExamRecoveryIncidents.SingleAsync()).ConsumedAt.Should().NotBeNull();
        (await handler.Handle(report with { Report = new SyncReport(0) }, default)).IsSuccess.Should().BeTrue();
        var done = await new SubmitOfficialExamCommandHandler(db).Handle(finish, default);
        done.IsSuccess.Should().BeTrue(done.Error);
        (await RecoveryGate.BlocksClose(db, fx.Shift.Id, default)).Should().BeFalse();
    }

    private sealed record V4KioskFixture(
        OralExamDbContext Db,
        User Head,
        User Officer,
        User Lecturer,
        User Student,
        Course Course,
        ExamStructure Structure,
        ExamStructureSection Section1,
        ExamStructureSection Section2,
        ExamStructureSlot Slot1A,
        ExamStructureSlot Slot1B,
        ExamStructureSlot Slot2A,
        ExamStructureSlot Slot2B,
        ExamQuestion Q1StimulusMulti,
        ExamQuestionItem Q1Item1,
        ExamQuestionItem Q1Item2,
        ExamQuestion Q2Writing,
        ExamQuestion Q3OralStandard,
        ExamQuestion Q4ContextOral,
        OfficialExamSession Session,
        RealExamSessionShift Shift,
        OfficialExamSessionSet SessionSet,
        StudentExamTicket Ticket,
        DateTime StartUtc);

    private static OralExamDbContext CreateDb()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"mf04-v4-kiosk-{Guid.NewGuid():N}")
            .Options;
        return new OralExamDbContext(options);
    }

    private static async Task<V4KioskFixture> SeedV4FixtureAsync(
        bool sec1StrictTimers = true,
        bool sec1AllowSlotCarryOver = true,
        bool sec2StrictTimers = true,
        bool sec2AllowSlotCarryOver = false,
        int sec1DurationMinutes = 5,
        int sec2DurationMinutes = 3,
        int slot1ADurationSeconds = 90,
        int slot1BDurationSeconds = 90,
        int slot2ADurationSeconds = 60,
        int slot2BDurationSeconds = 90,
        int? slot1AMaxAudioPlays = 2,
        bool shiftPublished = true,
        bool ticketStarted = true,
        int shiftEndOffsetMinutes = 60,
        int? shiftEndOffsetSeconds = null,
        bool audioOnly = false,
        bool legacyTicket = true,
        Action<ExamStructureSlot, ExamQuestion, Course, OralExamDbContext>? configureBeforeSave = null)
    {
        var db = CreateDb();
        var utcNow = DateTime.UtcNow;
        var startUtc = new DateTime(utcNow.Year, utcNow.Month, utcNow.Day, utcNow.Hour, utcNow.Minute, utcNow.Second, DateTimeKind.Utc);

        var head = new User { Id = Guid.NewGuid(), Email = "head@v4k.test", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@v4k.test", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "proctor@v4k.test", FullName = "Giám thị", Role = UserRole.Proctor, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec@v4k.test", FullName = "Giảng viên", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@v4k.test", FullName = "Sinh viên V4", StudentCode = "SE181001", Role = UserRole.Student, IsActive = true };

        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(1)), IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Cross-Platform", SemesterId = sem.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo1 = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Design", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };

        var typeMultiOral = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = audioOnly ? "AUDIO_QA" : "LISTEN_SPEAK",
            Name = "Nghe nói đa câu con",
            ArchetypeCode = audioOnly ? QuestionArchetype.AudioPromptOral : QuestionArchetype.StimulusMultiOral,
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = head.Id
        };
        var typeWriting = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ESSAY",
            Name = "Viết luận",
            ArchetypeCode = QuestionArchetype.TextWriting,
            DisplayOrder = 2,
            IsActive = true,
            CreatedBy = head.Id
        };
        var typeOralStandard = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ORAL",
            Name = "Vấn đáp chuẩn",
            ArchetypeCode = QuestionArchetype.OralStandard,
            DisplayOrder = 3,
            IsActive = true,
            CreatedBy = head.Id
        };
        var typeContextFollowUp = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "CTX_ORAL",
            Name = "Phản biện ngữ cảnh",
            ArchetypeCode = QuestionArchetype.OralReproduction,
            DisplayOrder = 4,
            IsActive = true,
            CreatedBy = head.Id
        };

        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric 10đ",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Nội dung", MaxScore = 6m, Weight = 0.6m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Lập luận", MaxScore = 4m, Weight = 0.4m, OrderIndex = 2 }
            ]
        };

        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "Blueprint V4.1",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 4,
            DurationMinutes = sec1DurationMinutes + sec2DurationMinutes,
            IsActive = true,
            RequiredSetCount = 1
        };

        var sec1 = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 1,
            Title = "Phần 1: Nghe nói & Viết",
            DurationMinutes = sec1DurationMinutes,
            HasStrictSlotTimers = sec1StrictTimers,
            AllowSlotCarryOver = sec1StrictTimers && sec1AllowSlotCarryOver
        };
        var sec2 = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 2,
            Title = "Phần 2: Vấn đáp & Phản biện",
            DurationMinutes = sec2DurationMinutes,
            HasStrictSlotTimers = sec2StrictTimers,
            AllowSlotCarryOver = sec2StrictTimers && sec2AllowSlotCarryOver
        };

        var slot1A = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = sec1.Id,
            GlobalOrderIndex = 1,
            SlotOrderInSection = 1,
            QuestionTypeId = typeMultiOral.Id,
            Difficulty = QuestionDifficulty.Medium,
            MaxPoints = 3.0m,
            InputMode = ExamInputMode.VoiceWithTranscriptEdit,
            TranscriptBufferSeconds = 60,
            HasFollowUp = true,
            MaxFollowUpQuestions = 1,
            DurationSeconds = sec1StrictTimers ? slot1ADurationSeconds : null,
            PrepSeconds = 15,
            MinSubItems = 2,
            MaxSubItems = 3,
            GradingMode = SlotGradingMode.TranscriptRubric,
            MaxAudioPlays = slot1AMaxAudioPlays,
            AllowNotepad = true,
            KeepStimulusVisible = true
        };
        var slot1B = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = sec1.Id,
            GlobalOrderIndex = 2,
            SlotOrderInSection = 2,
            QuestionTypeId = typeWriting.Id,
            Difficulty = QuestionDifficulty.Medium,
            MaxPoints = 3.0m,
            InputMode = ExamInputMode.VoiceWithTranscriptEdit,
            TranscriptBufferSeconds = 60,
            HasFollowUp = false,
            MaxFollowUpQuestions = 0,
            DurationSeconds = sec1StrictTimers ? slot1BDurationSeconds : null,
            GradingMode = SlotGradingMode.TextRubric,
            AllowNotepad = true,
            KeepStimulusVisible = true
        };
        var slot2A = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = sec2.Id,
            GlobalOrderIndex = 3,
            SlotOrderInSection = 1,
            QuestionTypeId = typeOralStandard.Id,
            Difficulty = QuestionDifficulty.Easy,
            MaxPoints = 2.0m,
            InputMode = ExamInputMode.VoiceOnly,
            HasFollowUp = false,
            MaxFollowUpQuestions = 0,
            DurationSeconds = sec2StrictTimers ? slot2ADurationSeconds : null,
            GradingMode = SlotGradingMode.TranscriptRubric
        };
        var slot2B = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = sec2.Id,
            GlobalOrderIndex = 4,
            SlotOrderInSection = 2,
            QuestionTypeId = typeContextFollowUp.Id,
            Difficulty = QuestionDifficulty.Hard,
            MaxPoints = 2.0m,
            InputMode = ExamInputMode.VoiceOnly,
            HasFollowUp = false,
            MaxFollowUpQuestions = 0,
            DurationSeconds = sec2StrictTimers ? slot2BDurationSeconds : null,
            ContextSourceSlotId = slot1B.Id,
            GradingMode = SlotGradingMode.CrossBlockCheck
        };

        var q1 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeMultiOral.Id,
            RubricId = rubric.Id,
            Title = "Tình huống Microservices",
            Content = "Nghe đoạn hội thoại kiến trúc hệ thống và trả lời 2 câu hỏi con.",
            SampleAnswer = new string('M', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            AudioObjectKey = $"exam-media/questions/{course.Id:D}/00000000000000000000000000000001.mp3",
            SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var q1Item1 = new ExamQuestionItem
        {
            Id = Guid.NewGuid(),
            ExamQuestionId = q1.Id,
            OrderIndex = 1,
            PromptText = "Câu con 1: Xác định điểm nghẽn chính trong hệ thống.",
            ExpectedAnswer = "SECRET_EXPECTED_ANSWER_1",
            ScoringNotes = "SECRET_SCORING_NOTES_1",
            InternalWeight = 1.00m,
            PromptTtsAudioKey = $"exam-media/questions/{course.Id:D}/00000000000000000000000000000002.mp3"
        };
        var q1Item2 = new ExamQuestionItem
        {
            Id = Guid.NewGuid(),
            ExamQuestionId = q1.Id,
            OrderIndex = 2,
            PromptText = "Câu con 2: Đề xuất giải pháp chống quá tải.",
            ExpectedAnswer = "SECRET_EXPECTED_ANSWER_2",
            ScoringNotes = "SECRET_SCORING_NOTES_2",
            InternalWeight = 2.00m,
            PromptTtsAudioKey = $"exam-media/questions/{course.Id:D}/00000000000000000000000000000003.mp3"
        };

        var q2 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeWriting.Id,
            RubricId = rubric.Id,
            Title = "Viết báo cáo Clean Architecture",
            Content = "Viết bài phân tích ngắn 150-300 từ về lợi ích của Dependency Inversion.",
            SampleAnswer = new string('W', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Analyze,
            AuthoringConfigJson = "{\"minWords\":150,\"maxWords\":300}",
            SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var q3 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeOralStandard.Id,
            RubricId = rubric.Id,
            Title = "Câu vấn đáp chuẩn",
            Content = "Trình bày nguyên lý Idempotency trong REST API.",
            SampleAnswer = new string('O', 60),
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var q4 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeContextFollowUp.Id,
            RubricId = rubric.Id,
            Title = "Phản biện từ bài viết",
            Content = "Bảo vệ quan điểm thiết kế đã trình bày ở phần viết.",
            SampleAnswer = new string('C', 60),
            Difficulty = QuestionDifficulty.Hard,
            BloomLevel = BloomLevel.Evaluate,
            SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "V4-SET-01",
            Status = ExamSetStatus.Official,
            IsActive = true,
            CreatedBy = lecturer.Id
        };

        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = structure.Id,
            Title = "Thi cuối kỳ V4.1",
            ExamDate = DateOnly.FromDateTime(startUtc),
            Status = "in_progress"
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca V4 Lab 01",
            RoomLab = "AL-301",
            StartTime = startUtc.AddMinutes(-5),
            EndTime = shiftEndOffsetSeconds.HasValue
                ? startUtc.AddSeconds(shiftEndOffsetSeconds.Value)
                : startUtc.AddMinutes(shiftEndOffsetMinutes),
            MaxSeats = 24,
            ProctorUserId = proctor.Id,
            ExaminerUserId = lecturer.Id,
            Status = "in_progress",
            IsExamPublished = shiftPublished,
            // Bộ test clock/audio/writing không kiểm thử chính sách ảnh điểm danh.
            // Tắt policy này trong fixture để mỗi test chỉ thất bại vì contract đang kiểm thử.
            CheckInPhotoPolicy = CheckInPhotoPolicy.Disabled
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            SemesterId = sem.Id,
            CourseId = course.Id,
            ExamSetId = examSet.Id,
            StructureId = structure.Id,
            HandedOverBy = head.Id,
            HandedOverAt = startUtc.AddHours(-1)
        };
        var candidate = new OfficialExamCandidate
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            StudentId = student.Id,
            ImportedBy = officer.Id
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 7,
            Status = ticketStarted ? ExamTicketStatus.InProgress : ExamTicketStatus.Scheduled
        };

        db.Users.AddRange(head, officer, proctor, lecturer, student);
        db.Semesters.Add(sem);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseClos.Add(clo1);
        db.CourseQuestionTypes.AddRange(typeMultiOral, typeWriting, typeOralStandard, typeContextFollowUp);
        db.Rubrics.Add(rubric);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.AddRange(sec1, sec2);
        db.ExamStructureSlots.AddRange(slot1A, slot1B, slot2A, slot2B);
        db.ExamQuestions.AddRange(q1, q2, q3, q4);
        db.ExamQuestionItems.AddRange(q1Item1, q1Item2);
        db.ExamSets.Add(examSet);
        db.ExamSetQuestions.AddRange(
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q1.Id, StructureSlotId = slot1A.Id, OrderIndex = 1 },
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q2.Id, StructureSlotId = slot1B.Id, OrderIndex = 2 },
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q3.Id, StructureSlotId = slot2A.Id, OrderIndex = 3 },
            new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = q4.Id, StructureSlotId = slot2B.Id, OrderIndex = 4 });
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.OfficialExamSessionSets.Add(sessionSet);
        db.OfficialExamCandidates.Add(candidate);
        db.StudentExamTickets.Add(ticket);
        configureBeforeSave?.Invoke(slot1B, q2, course, db);
        await db.SaveChangesAsync();

        if (ticketStarted)
        {
            await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(
                db,
                ticket,
                shift,
                startUtc,
                default);
            // Existing v4 tests model attempts started before shared clocks rolled out.
            if (legacyTicket)
            {
                db.TicketSlotStates.RemoveRange(await db.TicketSlotStates.ToListAsync());
                await db.SaveChangesAsync();
                await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(db, ticket, shift, startUtc, default);
            }
        }

        return new V4KioskFixture(
            db, head, officer, lecturer, student, course, structure,
            sec1, sec2, slot1A, slot1B, slot2A, slot2B,
            q1, q1Item1, q1Item2, q2, q3, q4,
            session, shift, sessionSet, ticket, startUtc);
    }

    [Fact]
    public async Task SharedClock_AllowsOutOfOrderAudio_PreservesLimits_AndClosesWholeSection()
    {
        var fx = await SeedV4FixtureAsync(legacyTicket: false, configureBeforeSave: (slot, question, course, _) =>
        {
            slot.MaxAudioPlays = 1;
            question.AudioObjectKey = $"exam-media/questions/{course.Id:D}/00000000000000000000000000000009.mp3";
        });
        await using var db = fx.Db;
        const string device = "BYOD-SHARED-CLOCK-01";
        var checkIn = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;
        checkIn.Value.ActiveSlotId.Should().BeNull();
        var slots = checkIn.Value.SlotStates!;
        slots.Should().HaveCount(4).And.OnlyContain(s => s.AllocatedSeconds == null && s.DeadlineUtc == null);
        slots.Count(s => s.Status == TicketSlotStatus.InProgress).Should().Be(2);
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(20), TimeSpan.Zero));
        var audio = new ConsumeSlotAudioPlayCommandHandler(db, clock);
        ConsumeSlotAudioPlayCommand Play(Guid slotId) =>
            new(fx.Student.Id, fx.Ticket.Id, slotId, Guid.NewGuid(), device, token);
        var play = await audio.Handle(Play(fx.Slot1B.Id), default);
        play.IsSuccess.Should().BeTrue(play.Error);

        var resume = await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(
            db, fx.Ticket, fx.Shift, fx.StartUtc.AddSeconds(130), default);
        resume.ActiveSlotId.Should().BeNull();
        clock.Set(new DateTimeOffset(fx.StartUtc.AddSeconds(130), TimeSpan.Zero));
        var replay = await audio.Handle(Play(fx.Slot1B.Id), default);
        replay.Error.Should().Be(OfficialExamErrors.AudioPlayLimitExceeded);
        var earlier = await audio.Handle(Play(fx.Slot1A.Id), default);
        earlier.IsSuccess.Should().BeTrue(earlier.Error);

        var complete = new CompleteTicketSectionCommandHandler(db, clock);
        var command = new CompleteTicketSectionCommand(fx.Student.Id, fx.Ticket.Id, fx.Section1.Id,
            SectionCompletionReason.ManualNext, false, device, token);
        (await complete.Handle(command, default)).IsSuccess.Should().BeFalse();
        var next = await complete.Handle(command with { ConfirmUnanswered = true }, default);
        next.IsSuccess.Should().BeTrue(next.Error);
        next.Value.ActiveSectionId.Should().Be(fx.Section2.Id);
        next.Value.ActiveSlotId.Should().BeNull();
        next.Value.SlotStates!.Count(s => s.Status == TicketSlotStatus.InProgress).Should().Be(2);
        (await audio.Handle(Play(fx.Slot1A.Id), default)).IsSuccess.Should().BeFalse();
    }

    [Fact(DisplayName = "V4K-01: Tầng Section cứng 0s carry-over, đóng mọi TicketSlotStates của Phần cũ và tự mở Slot 1 của Phần kế tiếp")]
    public async Task SectionClock_StrictZeroCarryOver_ClosesOldSlots_AndActivatesNextSectionSlot1()
    {
        var fx = await SeedV4FixtureAsync();
        await using var _ = fx.Db;

        var deviceId = "BYOD-V4-CLOCK-0001";
        var checkInHandler = new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator());
        var checkIn = await checkInHandler.Handle(
            new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"),
            default);

        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        checkIn.Value.ActiveSectionId.Should().Be(fx.Section1.Id);
        checkIn.Value.ActiveSlotId.Should().Be(fx.Slot1A.Id);
        checkIn.Value.SlotStates.Should().HaveCount(4);
        checkIn.Value.SlotStates!.Single(s => s.SlotId == fx.Slot1A.Id).Status.Should().Be(TicketSlotStatus.InProgress);
        checkIn.Value.SlotStates!.Single(s => s.SlotId == fx.Slot1B.Id).Status.Should().Be(TicketSlotStatus.NotStarted);
        checkIn.Value.SlotStates!.Single(s => s.SlotId == fx.Slot2A.Id).Status.Should().Be(TicketSlotStatus.NotStarted);

        // Hoàn thành Phần 1 sớm khi còn 240 giây -> carry-over giữa Section BẮT BUỘC = 0!
        var completeTime = fx.StartUtc.AddSeconds(60);
        var clock = new MutableTimeProvider(new DateTimeOffset(completeTime, TimeSpan.Zero));
        var completeSectionHandler = new CompleteTicketSectionCommandHandler(fx.Db, clock);
        var sec1Complete = await completeSectionHandler.Handle(
            new CompleteTicketSectionCommand(
                fx.Student.Id,
                fx.Ticket.Id,
                fx.Section1.Id,
                SectionCompletionReason.ManualNext,
                ConfirmUnanswered: true,
                deviceId,
                checkIn.Value.ActiveSessionToken),
            default);

        sec1Complete.IsSuccess.Should().BeTrue(sec1Complete.Error);
        sec1Complete.Value.UnusedSecondsCarriedOver.Should().Be(0);
        sec1Complete.Value.NextSection.Should().NotBeNull();
        sec1Complete.Value.NextSection!.SectionId.Should().Be(fx.Section2.Id);
        sec1Complete.Value.NextSection.CarryOverSeconds.Should().Be(0);
        sec1Complete.Value.NextSection.DeadlineUtc.Should().Be(completeTime.AddMinutes(3));

        // Slot 1A và 1B thuộc Section 1 đều đã đóng với MANUAL_NEXT, unused = 0
        var slot1AState = sec1Complete.Value.SlotStates!.Single(s => s.SlotId == fx.Slot1A.Id);
        var slot1BState = sec1Complete.Value.SlotStates!.Single(s => s.SlotId == fx.Slot1B.Id);
        slot1AState.Status.Should().Be(TicketSlotStatus.Completed);
        slot1AState.CompletionReason.Should().Be(SlotCompletionReason.ManualNext);
        slot1AState.UnusedSecondsCarriedOut.Should().Be(0);
        slot1BState.Status.Should().Be(TicketSlotStatus.Completed);
        slot1BState.CompletionReason.Should().Be(SlotCompletionReason.ManualNext);

        // Slot 2A của Section 2 tự kích hoạt IN_PROGRESS với deadline = min(now + 60s, sec2.DeadlineUtc)
        sec1Complete.Value.ActiveSlotId.Should().Be(fx.Slot2A.Id);
        var slot2AState = sec1Complete.Value.SlotStates!.Single(s => s.SlotId == fx.Slot2A.Id);
        slot2AState.Status.Should().Be(TicketSlotStatus.InProgress);
        slot2AState.DeadlineUtc.Should().Be(completeTime.AddSeconds(60));
    }

    [Fact(DisplayName = "V4K-02: Tầng Slot hỗ trợ carry-over nội bộ (chặn trần tại Section.DeadlineUtc), idempotent 100%, và các chốt chặn 409")]
    public async Task SlotClock_IntraSectionCarryOver_CeilingAndGuards()
    {
        // Section 1 dài 2 phút (120s), Slot 1A = 60s, Slot 1B = 60s (tổng 120s <= 120s hợp lệ), nhưng ca thi kết thúc tại +100s nên trần Section 1 bị chặn tại +100s!
        var fx = await SeedV4FixtureAsync(
            sec1StrictTimers: true,
            sec1AllowSlotCarryOver: true,
            sec1DurationMinutes: 2,
            slot1ADurationSeconds: 60,
            slot1BDurationSeconds: 60,
            shiftEndOffsetSeconds: 100);
        await using var _ = fx.Db;

        var deviceId = "BYOD-V4-SLOT-0002";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;

        var now = fx.StartUtc.AddSeconds(20); // Còn 40s trên Slot 1A, còn 80s trên Section 1 (trần +100s), Slot 1B cần 60s -> headroom tối đa = 20s
        var clock = new MutableTimeProvider(new DateTimeOffset(now, TimeSpan.Zero));
        var handler = new CompleteTicketSlotCommandHandler(fx.Db, clock);

        // 1. Đóng Slot NOT_STARTED -> 409 SLOT_NOT_STARTED
        var notStartedRes = await handler.Handle(
            new CompleteTicketSlotCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1B.Id, SlotCompletionReason.ManualNext, true, deviceId, token),
            default);
        notStartedRes.IsSuccess.Should().BeFalse();
        notStartedRes.Error.Should().Contain("SLOT_NOT_STARTED");

        // 2. Đóng SLOT_TIMEOUT khi chưa hết giờ -> 409 SLOT_NOT_TIMED_OUT
        var prematureTimeout = await handler.Handle(
            new CompleteTicketSlotCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, SlotCompletionReason.SlotTimeout, true, deviceId, token),
            default);
        prematureTimeout.IsSuccess.Should().BeFalse();
        prematureTimeout.Error.Should().Contain("SLOT_NOT_TIMED_OUT");

        // 3. ConfirmUnanswered = false khi chưa nộp câu con -> 409 UNANSWERED_QUESTIONS_IN_SLOT
        var unansweredGuard = await handler.Handle(
            new CompleteTicketSlotCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, SlotCompletionReason.ManualNext, false, deviceId, token),
            default);
        unansweredGuard.IsSuccess.Should().BeFalse();
        unansweredGuard.Error.Should().Contain("UNANSWERED_QUESTIONS_IN_SLOT");

        // 4. MANUAL_NEXT hợp lệ -> carry-over 40s bị chặn trần ở headroom 20s (deadline Slot 1B == Section 1 DeadlineUtc == +100s!)
        var complete1A = await handler.Handle(
            new CompleteTicketSlotCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, SlotCompletionReason.ManualNext, true, deviceId, token),
            default);
        complete1A.IsSuccess.Should().BeTrue(complete1A.Error);
        complete1A.Value.CompletedSlot.Status.Should().Be(TicketSlotStatus.Completed);
        complete1A.Value.UnusedSecondsCarriedOver.Should().Be(20);
        complete1A.Value.ActiveSlotId.Should().Be(fx.Slot1B.Id);
        complete1A.Value.NextSlot!.CarryOverSeconds.Should().Be(20);
        complete1A.Value.NextSlot.DeadlineUtc.Should().Be(fx.StartUtc.AddSeconds(100));

        // 5. Idempotent replay trên Slot 1A -> 200 OK nguyên trạng
        var replay1A = await handler.Handle(
            new CompleteTicketSlotCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, SlotCompletionReason.ManualNext, true, deviceId, token),
            default);
        replay1A.IsSuccess.Should().BeTrue(replay1A.Error);
        replay1A.Value.UnusedSecondsCarriedOver.Should().Be(20);

        // 6. Kiểm chứng nhánh AllowSlotCarryOver = false: hoàn thành Slot 2A sớm -> carry = 0
        var fxNoCarry = await SeedV4FixtureAsync(sec1StrictTimers: true, sec1AllowSlotCarryOver: false, sec1DurationMinutes: 5, slot1ADurationSeconds: 90, slot1BDurationSeconds: 90);
        await using var _2 = fxNoCarry.Db;
        var checkIn2 = await new CheckInExamTicketCommandHandler(fxNoCarry.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fxNoCarry.Student.Id, fxNoCarry.Ticket.Id, "127.0.0.1", fxNoCarry.StartUtc, deviceId, "4.1.0"), default);
        var noCarryHandler = new CompleteTicketSlotCommandHandler(
            fxNoCarry.Db,
            new MutableTimeProvider(new DateTimeOffset(fxNoCarry.StartUtc.AddSeconds(15), TimeSpan.Zero)));
        var doneNoCarry = await noCarryHandler.Handle(
            new CompleteTicketSlotCommand(fxNoCarry.Student.Id, fxNoCarry.Ticket.Id, fxNoCarry.Slot1A.Id, SlotCompletionReason.ManualNext, true, deviceId, checkIn2.Value.ActiveSessionToken),
            default);
        doneNoCarry.IsSuccess.Should().BeTrue(doneNoCarry.Error);
        doneNoCarry.Value.UnusedSecondsCarriedOver.Should().Be(0);
        doneNoCarry.Value.NextSlot!.CarryOverSeconds.Should().Be(0);
    }

    [Fact(DisplayName = "V4K-03: Fast-Forward 2 tầng (Section → Slot) khi Đổi máy BYOD sau blur-lock và Heartbeat, bảo toàn AudioPlayCount & WritingDraft")]
    public async Task TwoTierFastForward_ByodRebindAndHeartbeat_PreservesAudioCountAndWritingDraft()
    {
        var fx = await SeedV4FixtureAsync(
            sec1StrictTimers: true,
            sec1DurationMinutes: 3,
            slot1ADurationSeconds: 60,
            slot1BDurationSeconds: 120,
            sec2StrictTimers: true,
            sec2DurationMinutes: 3,
            slot2ADurationSeconds: 60,
            slot2BDurationSeconds: 120);
        await using var _ = fx.Db;

        var deviceA = "BYOD-DEVICE-AAAA-001";
        var deviceB = "BYOD-DEVICE-BBBB-002";
        var checkInHandler = new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator());
        var checkInA = await checkInHandler.Handle(
            new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceA, "4.1.0"),
            default);
        checkInA.IsSuccess.Should().BeTrue(checkInA.Error);
        var tokenA = checkInA.Value.ActiveSessionToken!;

        // 1. Tiêu thụ 1 lượt nghe Audio trên Slot 1A (AudioPlayCount = 1) sau thời gian chuẩn bị 15s
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(16), TimeSpan.Zero));
        var playRes = await new ConsumeSlotAudioPlayCommandHandler(fx.Db, clock)
            .Handle(new ConsumeSlotAudioPlayCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, Guid.NewGuid(), deviceA, tokenA), default);
        playRes.IsSuccess.Should().BeTrue(playRes.Error);
        playRes.Value.AudioPlayCount.Should().Be(1);

        // 2. Vi phạm 4 lần WINDOW_BLUR -> khóa tạm BYOD (Status == LOCKED, IsLocked == false) NHƯNG vẫn bảo toàn Section/Slot states
        var antiCheatHandler = new LogAntiCheatEventCommandHandler(fx.Db);
        for (var i = 1; i <= 4; i++)
        {
            var ac = await antiCheatHandler.Handle(
                new LogAntiCheatEventCommand(fx.Student.Id, fx.Ticket.Id, fx.Shift.Id, fx.Student.Id, "WINDOW_BLUR", "medium", $"Blur {i}", Guid.NewGuid().ToString(), deviceA, tokenA),
                default);
            ac.IsSuccess.Should().BeTrue(ac.Error);
        }
        var lockedSlot1A = await fx.Db.TicketSlotStates.AsNoTracking().SingleAsync(s => s.TicketId == fx.Ticket.Id && s.SlotId == fx.Slot1A.Id);
        lockedSlot1A.Status.Should().Be(TicketSlotStatus.InProgress);
        lockedSlot1A.AudioPlayCount.Should().Be(1);

        // 3. Khảo thí mở khóa đổi máy chết nguồn BYOD & thí sinh đổi sang Device B sau khi Slot 1A quá hạn (+70s > +60s + 5s grace) -> Fast-Forward sang Slot 1B!
        var rebindTime = fx.StartUtc.AddSeconds(70); // Slot 1A hết hạn tại +60s (> +65s grace) -> tua sang Slot 1B!
        clock.Set(new DateTimeOffset(rebindTime, TimeSpan.Zero));
        var unlockRes = await new UnlockExamTicketDeviceCommandHandler(fx.Db, clock)
            .Handle(
                new UnlockExamTicketDeviceCommand(
                    fx.Officer.Id,
                    fx.Ticket.Id,
                    "Máy laptop sinh viên bị sập nguồn cần chuyển sang máy dự phòng.",
                    ReconciliationConfirmed: true,
                    ForceDeadDeviceReplacement: true),
                default);
        unlockRes.IsSuccess.Should().BeTrue(unlockRes.Error);

        var bindCheckInB = await checkInHandler.Handle(
            new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", rebindTime, deviceB, "4.1.0"),
            default);
        bindCheckInB.IsSuccess.Should().BeTrue(bindCheckInB.Error);
        var tokenB = bindCheckInB.Value.ActiveSessionToken!;

        var resumeB = await new OralExamination.Application.Features.OfficialExams.Common.RecoveryHandler(fx.Db, clock)
            .Handle(
                new OralExamination.Application.Features.OfficialExams.Common.RecoveryRequest(
                    fx.Student.Id,
                    fx.Ticket.Id,
                    new OralExamination.Application.Features.OfficialExams.Common.SyncReport(0),
                    DeviceId: deviceB,
                    SessionToken: tokenB,
                    ResumeId: unlockRes.Value.RecoveryIncidentId),
                default);
        resumeB.IsSuccess.Should().BeTrue(resumeB.Error);

        var checkInB = await new KioskHeartbeatCommandHandler(fx.Db, clock).Handle(
            new KioskHeartbeatCommand(fx.Student.Id, fx.Ticket.Id, deviceB, tokenB, "4.1.0", "127.0.0.1", 65, true, 1),
            default);
        checkInB.IsSuccess.Should().BeTrue(checkInB.Error);
        checkInB.Value.ActiveSectionId.Should().Be(fx.Section1.Id);
        checkInB.Value.ActiveSlotId.Should().Be(fx.Slot1B.Id);
        var slot1AAfterRebind = checkInB.Value.SlotStates!.Single(s => s.SlotId == fx.Slot1A.Id);
        slot1AAfterRebind.Status.Should().Be(TicketSlotStatus.TimedOut);
        slot1AAfterRebind.CompletionReason.Should().Be(SlotCompletionReason.SlotTimeout);
        slot1AAfterRebind.AudioPlayCount.Should().Be(1); // Bảo toàn nguyên vẹn AudioPlayCount!

        // 4. Lưu nháp bài viết v2 trên Slot 1B
        clock.Set(new DateTimeOffset(fx.StartUtc.AddSeconds(90), TimeSpan.Zero));
        var draftRes = await new SaveWritingDraftCommandHandler(fx.Db, clock)
            .Handle(new SaveWritingDraftCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null,
                "Dependency Inversion decouples high-level policy from low-level implementation.", 2, 30, null, deviceB, tokenB), default);
        draftRes.IsSuccess.Should().BeTrue(draftRes.Error);

        // 5. Heartbeat sau khi Phần 1 quá hạn (+186s > 180s + 5s grace) -> tự động Fast-Forward 2 tầng sang Phần 2 & Slot 2A, bảo toàn bản nháp v2!
        clock.Set(new DateTimeOffset(fx.StartUtc.AddSeconds(190), TimeSpan.Zero));
        var hbRes = await new KioskHeartbeatCommandHandler(fx.Db, clock)
            .Handle(new KioskHeartbeatCommand(fx.Student.Id, fx.Ticket.Id, deviceB, tokenB, "4.1.0", "127.0.0.1", 65, true, 1), default);
        hbRes.IsSuccess.Should().BeTrue(hbRes.Error);
        hbRes.Value.ActiveSectionId.Should().Be(fx.Section2.Id);
        hbRes.Value.ActiveSlotId.Should().Be(fx.Slot2A.Id);
        hbRes.Value.SlotStates!.Single(s => s.SlotId == fx.Slot1B.Id).CompletionReason.Should().Be(SlotCompletionReason.SectionTimeout);

        var preservedDraft = await fx.Db.ExamQuestionSubmissions.AsNoTracking()
            .SingleAsync(s => s.TicketId == fx.Ticket.Id && s.ExamQuestionId == fx.Q2Writing.Id);
        preservedDraft.DraftVersion.Should().Be(2);
        preservedDraft.WrittenAnswerText.Should().Contain("Dependency Inversion");
    }

    [Theory(DisplayName = "V4K-04: Lobby Media Pre-Cache (TTL 5p), Refresh Media URLs, không lộ đáp án con & SubmittedQuestionItemIds sau F5")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task LobbyMediaPreCache_RefreshUrls_ZeroLeak_AndSubmittedQuestionItemIdsHydration(bool playback)
    {
        var fx = await SeedV4FixtureAsync(configureBeforeSave: (_, _, _, context) =>
        {
            var slot = context.ExamStructureSlots.Local.Single(s => s.GlobalOrderIndex == 1);
            slot.AllowRecordingPlayback = playback;
        });
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc, TimeSpan.Zero));
        var storage = new StubStorageService(clock);
        var deviceId = "BYOD-V4-MEDIA-0004";

        // 1. Check-in trả MediaPreCache gồm STIMULUS_AUDIO + 2 ITEM_TTS_AUDIO với TTL = 5 phút
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator(), storage)
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        checkIn.Value.MediaPreCache.Should().HaveCount(3);
        checkIn.Value.MediaPreCache!.Count(m => m.MediaKind == TicketMediaPreCacheHelper.StimulusAudioKind).Should().Be(1);
        checkIn.Value.MediaPreCache!.Count(m => m.MediaKind == TicketMediaPreCacheHelper.ItemTtsAudioKind).Should().Be(2);
        storage.LastDownloadExpiresIn.Should().Be(TimeSpan.FromMinutes(5));
        var token = checkIn.Value.ActiveSessionToken!;

        // 2. Nộp chính thức câu con 1 (FollowUpIndex = 0, pending) + 1 follow-up câu con 1 + 1 bản nháp viết ('draft')
        fx.Db.ExamQuestionSubmissions.AddRange(
            new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = fx.Ticket.Id,
                ExamQuestionId = fx.Q1StimulusMulti.Id,
                QuestionItemId = fx.Q1Item1.Id,
                IsFollowUp = false,
                FollowUpIndex = 0,
                TranscriptWhisper = "Trả lời câu con 1",
                RecordingCount = 2,
                AudioObjectKey = $"official-exams/{fx.Ticket.ShiftId:D}/{fx.Ticket.Id:D}/key-item1.webm",
                AudioVerifiedAt = fx.StartUtc.AddSeconds(20),
                GradingStatus = "pending",
                SubmittedAt = fx.StartUtc.AddSeconds(20)
            },
            new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = fx.Ticket.Id,
                ExamQuestionId = fx.Q1StimulusMulti.Id,
                QuestionItemId = fx.Q1Item1.Id,
                IsFollowUp = true,
                FollowUpIndex = 1,
                TranscriptWhisper = "Trả lời follow-up",
                GradingStatus = "pending",
                SubmittedAt = fx.StartUtc.AddSeconds(25)
            },
            new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = fx.Ticket.Id,
                ExamQuestionId = fx.Q2Writing.Id,
                QuestionItemId = null,
                IsFollowUp = false,
                FollowUpIndex = 0,
                WrittenAnswerText = "Bản nháp bài viết chưa chốt",
                DraftVersion = 3,
                GradingStatus = "draft",
                SubmittedAt = fx.StartUtc.AddSeconds(30)
            });
        await fx.Db.SaveChangesAsync();

        // 3. F5/Reload qua GET /tickets/current: đổ đủ trường additive v4.1, SubmittedQuestionItemIds chỉ có [Q1Item1.Id], KHÔNG có ExpectedAnswer/ScoringNotes
        var currentTicket = await new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage)
            .Handle(new GetMyWorkstationTicketQuery(fx.Student.Id, "127.0.0.1", fx.StartUtc.AddSeconds(35), deviceId, token), default);
        currentTicket.IsSuccess.Should().BeTrue(currentTicket.Error);
        currentTicket.Value.MediaPreCache.Should().HaveCount(3);
        currentTicket.Value.SubmittedQuestionItemIds.Should().NotBeNull();
        currentTicket.Value.SubmittedQuestionItemIds.Should().Equal(fx.Q1Item1.Id);
        currentTicket.Value.Sections![0].HasStrictSlotTimers.Should().BeTrue();
        currentTicket.Value.Sections[0].AllowSlotCarryOver.Should().BeTrue();
        currentTicket.Value.Sections[0].SlotIds.Should().Equal(fx.Slot1A.Id, fx.Slot1B.Id);

        var q1Dto = currentTicket.Value.Questions!.Single(q => q.QuestionId == fx.Q1StimulusMulti.Id);
        q1Dto.MaxReRecordings.Should().Be(1);
        q1Dto.AllowRecordingPlayback.Should().Be(playback);
        var recording = q1Dto.RecordingStates!.Should().ContainSingle().Which;
        recording.QuestionItemId.Should().Be(fx.Q1Item1.Id);
        recording.RecordingCount.Should().Be(2);
        if (playback)
            recording.PlaybackUrl.Should().Contain("key-item1.webm");
        else
            recording.PlaybackUrl.Should().BeNull();
        q1Dto.QuestionTypeCode.Should().Be("LISTEN_SPEAK");
        q1Dto.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        q1Dto.MaxAudioPlays.Should().Be(2);
        q1Dto.AudioPresignedUrl.Should().Contain("00000000000000000000000000000001.mp3");
        q1Dto.Items.Should().HaveCount(2);
        q1Dto.Items![0].PromptTtsPresignedUrl.Should().Contain("00000000000000000000000000000002.mp3");
        typeof(KioskQuestionItemDto).GetProperty("ExpectedAnswer").Should().BeNull();
        typeof(KioskQuestionItemDto).GetProperty("ScoringNotes").Should().BeNull();

        var q2Dto = currentTicket.Value.Questions!.Single(q => q.QuestionId == fx.Q2Writing.Id);
        q2Dto.ArchetypeCode.Should().Be(QuestionArchetype.TextWriting);
        q2Dto.GradingMode.Should().Be(SlotGradingMode.TextRubric);
        q2Dto.AuthoringConfigJson.Should().Contain("minWords");
        q2Dto.SavedWritingDraft.Should().NotBeNull();
        q2Dto.SavedWritingDraft!.DraftVersion.Should().Be(3);

        // 4. F5/Reload qua GET /tickets/{id}: cũng trả SubmittedQuestionItemIds = [Q1Item1.Id] + SlotStates
        var ticketState = await new GetOfficialExamTicketStateQueryHandler(fx.Db)
            .Handle(new GetOfficialExamTicketStateQuery(fx.Student.Id, fx.Ticket.Id, deviceId, token), default);
        ticketState.IsSuccess.Should().BeTrue(ticketState.Error);
        ticketState.Value.SubmittedQuestionItemIds.Should().NotBeNull();
        ticketState.Value.SubmittedQuestionItemIds.Should().Equal(fx.Q1Item1.Id);
        ticketState.Value.ActiveSlotId.Should().Be(fx.Slot1A.Id);
        ticketState.Value.SlotStates.Should().HaveCount(4);

        // 5. RefreshTicketMediaUrls trả 3 URLs mới
        var refreshRes = await new RefreshTicketMediaUrlsCommandHandler(fx.Db, storage, clock)
            .Handle(new RefreshTicketMediaUrlsCommand(fx.Student.Id, fx.Ticket.Id, deviceId, token), default);
        refreshRes.IsSuccess.Should().BeTrue(refreshRes.Error);
        refreshRes.Value.MediaPreCache.Should().HaveCount(3);

    }

    [Fact]
    public async Task ClozeTicket_DoesNotRevealWordsInTitleOrItems()
    {
        var fx = await SeedV4FixtureAsync(configureBeforeSave: (_, _, _, context) =>
        {
            var type = context.CourseQuestionTypes.Local.Single(t => t.Code == "LISTEN_SPEAK");
            type.Code = "READ_ALOUD_CLOZE";
            type.ArchetypeCode = QuestionArchetype.OralClozeReadAloud;
            var question = context.ExamQuestions.Local.Single(q => q.QuestionTypeId == type.Id);
            question.Title = "Local customs";
            question.Content = "Learn [1:cu_____] and show [2:re_____].";
            var items = context.ExamQuestionItems.Local.Where(i => i.ExamQuestionId == question.Id).OrderBy(i => i.OrderIndex).ToArray();
            items[0].PromptText = "customs";
            items[1].PromptText = "respect";
        });
        await using var db = fx.Db;
        var storage = new StubStorageService(new MutableTimeProvider(new DateTimeOffset(fx.StartUtc, TimeSpan.Zero)));
        const string deviceId = "BYOD-V4-MEDIA-0004";
        var checkIn = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator(), storage)
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;
        var audioTicket = await new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage)
            .Handle(new GetMyWorkstationTicketQuery(fx.Student.Id, "127.0.0.1", fx.StartUtc.AddSeconds(36), deviceId, token), default);
        audioTicket.IsSuccess.Should().BeTrue(audioTicket.Error);
        var cloze = audioTicket.Value.Questions!.Single(q => q.QuestionId == fx.Q1StimulusMulti.Id);
        cloze.Title.Should().Be("Read aloud");
        cloze.Items!.Select(i => i.PromptText).Should().Equal("cu_____", "re_____");
        cloze.Content.Should().Be(fx.Q1StimulusMulti.Content);
    }

    [Fact]
    public async Task AudioOnlyTicket_HidesPromptAndRetainsSignedItemClips()
    {
        var fx = await SeedV4FixtureAsync(audioOnly: true);
        await using var db = fx.Db;
        var storage = new StubStorageService(new MutableTimeProvider(new DateTimeOffset(fx.StartUtc, TimeSpan.Zero)));
        const string deviceId = "BYOD-V4-MEDIA-0004";
        var checkIn = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator(), storage)
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;
        var audioTicket = await new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage)
            .Handle(new GetMyWorkstationTicketQuery(fx.Student.Id, "127.0.0.1", fx.StartUtc.AddSeconds(36), deviceId, token), default);
        audioTicket.IsSuccess.Should().BeTrue(audioTicket.Error);
        var audio = audioTicket.Value.Questions!.Single(q => q.QuestionId == fx.Q1StimulusMulti.Id);
        audio.QuestionTypeCode.Should().Be("AUDIO_QA");
        audio.Content.Should().BeEmpty();
        audio.Title.Should().Be("Nghe và trả lời");
        audio.AuthoringConfigJson.Should().BeNull();
        audio.Items!.Should().HaveCount(2).And.OnlyContain(i => i.PromptText == "" && i.PromptTtsPresignedUrl != null);
    }

    [Fact]
    public async Task OfflineAudio_ReservesFutureSlots_AndReconcilesOnlyPlayedOrdinals()
    {
        var fx = await SeedV4FixtureAsync(sec2StrictTimers: false, legacyTicket: false, configureBeforeSave: (_, _, _, db) =>
        {
            var future = db.ExamSetQuestions.Local.Single(q => q.OrderIndex == 3);
            future.StructureSlot!.MaxAudioPlays = 1;
            future.ExamQuestion.AudioObjectKey = "exam-media/questions/future.mp3";
        });
        await using var db = fx.Db;
        const string device = "BYOD-OFFLINE-AUDIO-001";
        var checkIn = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        var token = checkIn.Value.ActiveSessionToken!;
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(15), TimeSpan.Zero));
        var handler = new OfflineAudioCommandHandler(db, clock);
        var lease = Guid.NewGuid();
        OfflineAudioCommand Send(params OfflineAudioPlay[] plays) =>
            new(fx.Student.Id, fx.Ticket.Id, new(lease, plays), device, token);
        var first = fx.Slot1A.Id;
        var future = fx.Slot2A.Id;

        (await handler.Handle(Send(new OfflineAudioPlay(first, 1)), default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(Send() with { KioskSessionToken = "wrong" }, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(Send() with { ActorUserId = Guid.NewGuid() }, default)).IsSuccess.Should().BeFalse();
        var granted = await handler.Handle(Send(), default);
        granted.IsSuccess.Should().BeTrue(granted.Error);
        granted.Value.Slots.Should().BeEquivalentTo(new[]
        {
            new OfflineAudioCounter(first, 0, 2, 2),
            new OfflineAudioCounter(future, 0, 1, 1)
        });
        db.ChangeTracker.Clear();
        (await handler.Handle(Send(), default)).Value.Should().BeEquivalentTo(granted.Value);
        (await db.TicketSlotStates.SingleAsync(s => s.SlotId == future)).StartedAt.Should().BeNull();
        (await handler.Handle(Send() with { Request = new(Guid.NewGuid(), []) }, default))
            .Error.Should().Contain("AUDIO_LEASE_CONFLICT");
        var online = await new ConsumeSlotAudioPlayCommandHandler(db, clock).Handle(
            new(fx.Student.Id, fx.Ticket.Id, first, Guid.NewGuid(), device, token), default);
        online.Error.Should().Contain("AUDIO_LEASE_CONFLICT");

        var invalid = Send(new(first, 1), new(future, 2));
        (await handler.Handle(invalid, default)).Error.Should().Be(OfficialExamErrors.AudioPlayLimitExceeded);
        (await handler.Handle(Send(new(first, 1), new(first, 1)), default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(Send(new OfflineAudioPlay(fx.Slot1B.Id, 1)), default)).IsSuccess.Should().BeFalse();
        (await db.TicketSlotStates.SingleAsync(s => s.SlotId == first)).AudioPlayCount.Should().Be(0);

        // A valid new device session must not inherit the previous device's pending quota,
        // even if it presents the previous lease ID.
        var ticket = await db.StudentExamTickets.SingleAsync(s => s.Id == fx.Ticket.Id);
        var newToken = OfficialExamDeviceGuard.GenerateSessionToken();
        ticket.DeviceId = "BYOD-OFFLINE-AUDIO-002";
        ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(newToken);
        await db.SaveChangesAsync();
        (await handler.Handle(Send() with { DeviceId = ticket.DeviceId, KioskSessionToken = newToken }, default))
            .Error.Should().Contain("AUDIO_LEASE_CONFLICT");
        (await handler.Handle(Send(new OfflineAudioPlay(first, 1)), default)).IsSuccess.Should().BeFalse();
        ticket.DeviceId = device;
        ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token);
        await db.SaveChangesAsync();

        var slot = await db.TicketSlotStates.SingleAsync(s => s.SlotId == first);
        slot.Status = TicketSlotStatus.Completed;
        var section = await db.TicketSectionStates.SingleAsync(s => s.Id == slot.SectionStateId);
        section.Status = TicketSectionStatus.Completed;
        await db.SaveChangesAsync();
        (await handler.Handle(Send(new OfflineAudioPlay(first, 2)), default)).IsSuccess.Should().BeTrue();
        clock.Set(new DateTimeOffset(fx.StartUtc.AddMinutes(70), TimeSpan.Zero));
        (await handler.Handle(Send(), default)).IsSuccess.Should().BeFalse();
        ticket.Status = ExamTicketStatus.Submitted;
        await db.SaveChangesAsync();
        (await handler.Handle(Send(), default)).Error.Should().Be(OfficialExamErrors.TicketNotInProgress);
        var report = Send(new(first, 2), new(future, 1));
        var synced = await handler.Handle(report, default);
        synced.IsSuccess.Should().BeTrue(synced.Error);
        synced.Value.Slots.Should().OnlyContain(s => s.RemainingAudioPlays == 0);
        db.ChangeTracker.Clear();
        (await handler.Handle(report, default)).Value.Should().BeEquivalentTo(synced.Value);
        (await handler.Handle(Send(new OfflineAudioPlay(first, 1)), default)).Value.Should().BeEquivalentTo(synced.Value);
        (await db.AuditLogs.CountAsync(a => a.Action == "KIOSK_SLOT_AUDIO_RESERVED")).Should().Be(2);
        (await db.AuditLogs.CountAsync(a => a.Action == "KIOSK_SLOT_AUDIO_RECONCILED")).Should().Be(2);
        (await db.TicketSlotStates.SingleAsync(s => s.SlotId == first)).Status.Should().Be(TicketSlotStatus.Completed);
        var submittedTicket = await db.StudentExamTickets.SingleAsync(s => s.Id == fx.Ticket.Id);
        submittedTicket.Status.Should().Be(ExamTicketStatus.Submitted);
        submittedTicket.IsLocked = true;
        await db.SaveChangesAsync();
        (await handler.Handle(report, default)).Error.Should().Be(OfficialExamErrors.TicketLocked);
    }

    [Fact(DisplayName = "V4K-05: Đếm lượt nghe Audio nguyên tử (MaxAudioPlays, AUDIO_PLAY_LIMIT_EXCEEDED, SLOT_AUDIO_NOT_CONFIGURED, SLOT_LOCKED, untimed slot)")]
    public async Task ConsumeSlotAudioPlay_EnforcesLimit_ConfigAndClockGuards()
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: true, slot1ADurationSeconds: 60, slot1AMaxAudioPlays: 2);
        await using var _ = fx.Db;

        var deviceId = "BYOD-V4-AUDIO-0005";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        var token = checkIn.Value.ActiveSessionToken!;

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(16), TimeSpan.Zero));
        var handler = new ConsumeSlotAudioPlayCommandHandler(fx.Db, clock);

        // Lượt 1 -> 1/2
        var request = new ConsumeSlotAudioPlayCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, Guid.NewGuid(), deviceId, token);
        var play1 = await handler.Handle(request, default);
        play1.IsSuccess.Should().BeTrue(play1.Error);
        play1.Value.AudioPlayCount.Should().Be(1);
        play1.Value.RemainingAudioPlays.Should().Be(1);

        fx.Db.ChangeTracker.Clear();
        clock.Set(new DateTimeOffset(fx.StartUtc.AddSeconds(20), TimeSpan.Zero));
        var retry = await handler.Handle(request, default);
        retry.IsSuccess.Should().BeTrue(retry.Error);
        retry.Value.Should().BeEquivalentTo(play1.Value);
        (await handler.Handle(request with { DeviceId = "BYOD-OTHER-DEVICE-0001" }, default)).IsSuccess.Should().BeFalse();

        // Lượt 2 -> 2/2
        var play2 = await handler.Handle(new ConsumeSlotAudioPlayCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, Guid.NewGuid(), deviceId, token), default);
        play2.IsSuccess.Should().BeTrue(play2.Error);
        play2.Value.AudioPlayCount.Should().Be(2);
        play2.Value.RemainingAudioPlays.Should().Be(0);

        var delayed = await handler.Handle(request, default);
        delayed.IsSuccess.Should().BeTrue(delayed.Error);
        delayed.Value.Should().BeEquivalentTo(play2.Value);

        // Lượt 3 -> 409 AUDIO_PLAY_LIMIT_EXCEEDED
        var play3 = await handler.Handle(new ConsumeSlotAudioPlayCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, Guid.NewGuid(), deviceId, token), default);
        play3.IsSuccess.Should().BeFalse();
        play3.Error.Should().Contain("AUDIO_PLAY_LIMIT_EXCEEDED");

        // Slot 1B không có audio -> 422 SLOT_AUDIO_NOT_CONFIGURED
        var noAudio = await handler.Handle(new ConsumeSlotAudioPlayCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1B.Id, null, deviceId, token), default);
        noAudio.IsSuccess.Should().BeFalse();
        noAudio.Error.Should().Contain("SLOT_AUDIO_NOT_CONFIGURED");

        // Quá grace 5s trên Slot 1A -> 409 SLOT_LOCKED
        clock.Set(new DateTimeOffset(fx.StartUtc.AddSeconds(66), TimeSpan.Zero));
        var lockedPlay = await handler.Handle(request, default);
        lockedPlay.IsSuccess.Should().BeFalse();
        lockedPlay.Error.Should().Contain("SLOT_LOCKED");

        // Untimed slot (HasStrictSlotTimers = false, MaxAudioPlays = 1) vẫn theo dõi và giới hạn 1 lượt
        var fxUntimed = await SeedV4FixtureAsync(sec1StrictTimers: false, slot1AMaxAudioPlays: 1);
        await using var _2 = fxUntimed.Db;
        var checkInUntimed = await new CheckInExamTicketCommandHandler(fxUntimed.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fxUntimed.Student.Id, fxUntimed.Ticket.Id, "127.0.0.1", fxUntimed.StartUtc, deviceId, "4.1.0"), default);
        var untimedHandler = new ConsumeSlotAudioPlayCommandHandler(
            fxUntimed.Db,
            new MutableTimeProvider(new DateTimeOffset(fxUntimed.StartUtc.AddSeconds(16), TimeSpan.Zero)));
        var u1 = await untimedHandler.Handle(new ConsumeSlotAudioPlayCommand(fxUntimed.Student.Id, fxUntimed.Ticket.Id, fxUntimed.Slot1A.Id, null, deviceId, checkInUntimed.Value.ActiveSessionToken), default);
        u1.IsSuccess.Should().BeTrue(u1.Error);
        u1.Value.RemainingAudioPlays.Should().Be(0);
        var u2 = await untimedHandler.Handle(new ConsumeSlotAudioPlayCommand(fxUntimed.Student.Id, fxUntimed.Ticket.Id, fxUntimed.Slot1A.Id, null, deviceId, checkInUntimed.Value.ActiveSessionToken), default);
        u2.IsSuccess.Should().BeFalse();
        u2.Error.Should().Contain("AUDIO_PLAY_LIMIT_EXCEEDED");
    }

    [Fact(DisplayName = "V4K-06: Lưu nháp bài viết, kiểm tra phiên bản và chặn sửa trong 5 giây sau hạn Slot")]
    public async Task SaveWritingDraft_OptimisticConcurrency_AndGuards()
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: true, slot1ADurationSeconds: 30, slot1BDurationSeconds: 60);
        await using var _ = fx.Db;

        var deviceId = "BYOD-V4-DRAFT-0006";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        var token = checkIn.Value.ActiveSessionToken!;

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(10), TimeSpan.Zero));
        var draftHandler = new SaveWritingDraftCommandHandler(fx.Db, clock);

        // 1. DraftVersion < 1 -> INVALID_DRAFT_VERSION
        var badVer = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "text", 0, 5, null, deviceId, token), default);
        badVer.IsSuccess.Should().BeFalse();
        badVer.Error.Should().Contain("INVALID_DRAFT_VERSION");

        // 2. Câu Oral không được lưu nháp viết -> WRITING_NOT_ALLOWED_FOR_SLOT
        var wrongSlot = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q1StimulusMulti.Id, fx.Q1Item1.Id, "text", 1, 5, null, deviceId, token), default);
        wrongSlot.IsSuccess.Should().BeFalse();
        wrongSlot.Error.Should().Contain("WRITING_NOT_ALLOWED_FOR_SLOT");

        // 3. Chuyển sang Slot 1B để mở đồng hồ Slot viết
        var slotComplete = await new CompleteTicketSlotCommandHandler(fx.Db, clock)
            .Handle(new CompleteTicketSlotCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, SlotCompletionReason.ManualNext, true, deviceId, token), default);
        slotComplete.IsSuccess.Should().BeTrue(slotComplete.Error);
        var slot1BDeadline = slotComplete.Value.NextSlot!.DeadlineUtc!.Value;

        // 4. INSERT draft v1
        var v1 = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "First draft words here", 1, 12, null, deviceId, token), default);
        v1.IsSuccess.Should().BeTrue(v1.Error);
        v1.Value.DraftVersion.Should().Be(1);
        v1.Value.WordCount.Should().Be(4);
        v1.Value.IdempotentReplay.Should().BeFalse();

        // 5. UPDATE draft v2
        var v2 = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Second version with six clear words", 2, 25, null, deviceId, token), default);
        v2.IsSuccess.Should().BeTrue(v2.Error);
        v2.Value.DraftVersion.Should().Be(2);
        v2.Value.WordCount.Should().Be(6);
        v2.Value.IdempotentReplay.Should().BeFalse();

        // 6. Idempotent replay v2 == v2
        var v2Replay = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Second version with six clear words", 2, 25, null, deviceId, token), default);
        v2Replay.IsSuccess.Should().BeTrue(v2Replay.Error);
        v2Replay.Value.IdempotentReplay.Should().BeTrue();

        var collision = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "", 2, 25, null, deviceId, token), default);
        collision.Error.Should().Contain("DRAFT_CONTENT_CONFLICT");

        // 7. Stale draft v1 < v2 -> 409 STALE_DRAFT_VERSION [currentDraftVersion=2]
        var stale = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Old text", 1, 15, null, deviceId, token), default);
        stale.IsSuccess.Should().BeFalse();
        stale.Error.Should().Contain("STALE_DRAFT_VERSION");
        stale.Error.Should().Contain("[currentDraftVersion=2]");

        // M1: chỉ nhận nội dung mới đến hạn Slot. Khoảng đệm không cấp thêm giờ sửa.
        clock.Set(new DateTimeOffset(slot1BDeadline, TimeSpan.Zero));
        var atDeadline = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Last valid edit", 3, 54, null, deviceId, token), default);
        atDeadline.IsSuccess.Should().BeTrue(atDeadline.Error);
        clock.Set(new DateTimeOffset(slot1BDeadline.AddSeconds(5), TimeSpan.Zero));
        var withinGrace = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Final edit within grace window", 4, 55, null, deviceId, token), default);
        withinGrace.IsSuccess.Should().BeFalse();
        withinGrace.Error.Should().Contain("SLOT_LOCKED");
        (await fx.Db.ExamQuestionSubmissions.SingleAsync(s => s.ExamQuestionId == fx.Q2Writing.Id)).WrittenAnswerText.Should().Be("Last valid edit");

        clock.Set(new DateTimeOffset(slot1BDeadline.AddSeconds(6), TimeSpan.Zero));
        var pastGrace = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Too late", 4, 60, null, deviceId, token), default);
        pastGrace.IsSuccess.Should().BeFalse();
        pastGrace.Error.Should().Contain("SLOT_LOCKED");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task LocalChoice_StoresOnlyFirstOfTwo_AndReplaysVerifiedReceiptAfterLeaseExpiry(bool late)
    {
        var fx = await SeedV4FixtureAsync(false, false, false, false);
        await using var db = fx.Db;
        fx.Slot1A.MaxReRecordings = 1;
        await db.SaveChangesAsync();
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(20), TimeSpan.Zero));
        var storage = new StubStorageService(clock);
        const string device = "BYOD-V4-SUB-0007";
        var checkIn = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator(), storage)
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        var token = checkIn.Value.ActiveSessionToken!;
        var q = fx.Q1StimulusMulti.Id;
        var item = fx.Q1Item2.Id;
        if (late)
        {
            clock.Set(new DateTimeOffset(fx.Shift.EndTime.AddSeconds(60), TimeSpan.Zero));
            db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
            {
                Id = Guid.NewGuid(), TicketId = fx.Ticket.Id, QuestionId = q, QuestionItemId = item,
                Kind = "SYNC_TIMEOUT", Status = "LATE_ALLOWED", CaptureId = ValidSha256Hex,
                ReportedAt = fx.StartUtc, DetectedAt = fx.StartUtc
            });
            await db.SaveChangesAsync();
        }

        var config = new Microsoft.Extensions.Configuration.ConfigurationManager();
        config["Security:RecordingLeaseKey"] = Guid.NewGuid().ToString("N");
        var protector = new OralExamination.Infrastructure.Authentication.AesGcmOfficialExamRecordingLeaseProtector(config);
        var now = clock.GetUtcNow();
        var auth = await new CreateQuestionAudioUploadAuthorizationCommandHandler(db, storage, protector, clock: clock)
            .Handle(new CreateQuestionAudioUploadAuthorizationCommand(fx.Student.Id, fx.Ticket.Id, q, 0,
                Convert.ToBase64String(Convert.FromHexString(ValidSha256Hex)), device, token, now.UtcDateTime, item), default);
        auth.IsSuccess.Should().BeTrue(auth.Error);
        db.PendingRecordingDeletions.Single().DeleteAfterUtc.Should().BeAfter(auth.Value.ExpiresAt);
        if (late) auth.Value.ObjectKey.Should().Contain("_L");
        var submit = new SubmitOfficialQuestionAnswerCommandHandler(db, storage, clock, protector);
        var command = new SubmitOfficialQuestionAnswerCommand(fx.Student.Id, fx.Ticket.Id, q, 0, null,
            auth.Value.ObjectKey, ValidSha256Hex, "recorded", "recorded", null, 3, false, device, token, item,
            RecordingLeaseToken: auth.Value.RecordingLeaseToken, LocalRecordingCount: 2, ConfirmedTakeNumber: 1,
            LocalTakeTimesUtc: new DateTimeOffset?[] { now.AddSeconds(-10), now.AddSeconds(-1) });
        (await submit.Handle(command with { LocalTakeTimesUtc = [] }, default)).IsSuccess.Should().BeFalse();
        (await submit.Handle(command with { ConfirmedTakeNumber = 3 }, default)).IsSuccess.Should().BeFalse();
        (await submit.Handle(command with { EnableTakeSelection = true, LocalRecordingCount = null,
            ConfirmedTakeNumber = null, LocalTakeTimesUtc = null }, default)).IsSuccess.Should().BeFalse();
        var result = await submit.Handle(command, default);
        result.IsSuccess.Should().BeTrue(result.Error);
        clock.Set(now.AddHours(4));
        var replay = await submit.Handle(command, default);
        replay.IsSuccess.Should().BeTrue(replay.Error);
        replay.Value.SubmissionId.Should().Be(result.Value.SubmissionId);
        (await submit.Handle(command with { AudioHashSha256 = new string('a', 64) }, default)).IsSuccess.Should().BeFalse();
        var saved = db.ExamQuestionSubmissions.Single();
        saved.RecordingFinalized.Should().BeTrue();
        saved.RecordingCount.Should().Be(2);
        saved.SelectedTakeNumber.Should().Be(1);
        db.Set<RecordingTake>().Should().BeEmpty();
        db.PendingRecordingDeletions.Should().BeEmpty();
        var receipt = db.AuditLogs.Single(a => a.Action == "KIOSK_RECORDING_ACCEPTED");
        receipt.NewValues.Should().NotContain("recorded").And.NotContain(token);
        using var json = System.Text.Json.JsonDocument.Parse(receipt.NewValues!);
        json.RootElement.GetProperty("takes").GetArrayLength().Should().Be(2);
        json.RootElement.GetProperty("selectedTakeNumber").GetInt32().Should().Be(1);
        var history = new RecordingHistoryHandler(db);
        var query = new RecordingHistoryQuery(fx.Officer.Id, fx.Shift.Id, fx.Ticket.Id);
        (await history.Handle(query with { ActorId = fx.Student.Id }, default)).Error.Should().Be("FORBIDDEN");
        (await history.Handle(query with { ShiftId = Guid.NewGuid() }, default)).Error.Should().Be("NOT_FOUND");
        var entry = (await history.Handle(query, default)).Value.Single();
        entry.ItemOrder.Should().Be(2);
        entry.Takes[0].ClientRecordedAtUtc.Should().Be(now.AddSeconds(-10).UtcDateTime);
        if (late) db.ExamRecoveryIncidents.Single().ConsumedAt.Should().NotBeNull();
    }

    [Fact]
    public async Task LegacyTicket_SelectFirstTakeAfterRestart_SealsAndQueuesOnlyDiscardedAudio()
    {
        var fx = await SeedV4FixtureAsync(false, false, false, false);
        await using var db = fx.Db;
        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(20), TimeSpan.Zero));
        const string device = "BYOD-V4-SUB-0007";
        var checkIn = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator(), new StubStorageService(clock))
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, device, "4.1.0"), default);
        var part = db.TicketSectionStates.Single(s => s.SectionId == fx.Section1.Id);
        var answer = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(), TicketId = fx.Ticket.Id, ExamQuestionId = fx.Q1StimulusMulti.Id,
            QuestionItemId = fx.Q1Item2.Id, AudioVerifiedAt = fx.StartUtc, AudioObjectKey = "first.webm",
            AudioHashSha256 = ValidSha256Hex, GradingStatus = "pending", SubmittedAt = fx.StartUtc,
            RecordingCount = 1, SelectedTakeNumber = 1
        };
        answer.RecordingTakes.Add(RecordingTake.Capture(answer));
        answer.RecordingCount = 2;
        answer.SelectedTakeNumber = 2;
        answer.AudioObjectKey = "second.webm";
        answer.RecordingTakes.Add(RecordingTake.Capture(answer));
        db.ExamQuestionSubmissions.Add(answer);
        db.GradingJobs.Add(new GradingJob { Id = Guid.NewGuid(), Status = "pending", SubmissionId = answer.Id,
            WaitForSectionStateId = part.Id, CreatedAt = fx.StartUtc, UpdatedAt = fx.StartUtc });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var choose = new SelectRecordingCommandHandler(db, clock);
        var cmd = new SelectRecordingCommand(fx.Student.Id, fx.Ticket.Id, device, checkIn.Value.ActiveSessionToken,
            new RecordingSelectionRequest(answer.ExamQuestionId, answer.QuestionItemId, 2, 1, true));
        var result = await choose.Handle(cmd, default);
        result.IsSuccess.Should().BeTrue(result.Error);
        (await choose.Handle(cmd, default)).IsSuccess.Should().BeTrue();
        db.ExamQuestionSubmissions.Single().AudioObjectKey.Should().Be("first.webm");
        db.Set<RecordingTake>().Should().BeEmpty();
        db.PendingRecordingDeletions.Single().ObjectKey.Should().Be("second.webm");
    }

    [Fact(DisplayName = "V4K-07: Nộp từng lượt (multi-item key _Q01_I02_F0, TEXT_RUBRIC không cần audio/R2), SubmitOfficialExam promote draft & đóng SlotStates, LockExamTicket đóng SlotStates")]
    public async Task Submissions_FinalizeAndLock_HandleMultiItemOral_TextRubricAndSlotClosure()
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: false, sec1AllowSlotCarryOver: false, sec2StrictTimers: false, sec2AllowSlotCarryOver: false);
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(20), TimeSpan.Zero));
        var storage = new StubStorageService(clock);
        var deviceId = "BYOD-V4-SUB-0007";

        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator(), storage)
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        var token = checkIn.Value.ActiveSessionToken!;

        var authHandler = new CreateQuestionAudioUploadAuthorizationCommandHandler(fx.Db, storage);
        var submitAnsHandler = new SubmitOfficialQuestionAnswerCommandHandler(fx.Db, storage, clock);

        // 1. Multi-item oral: thiếu questionItemId -> 422 QUESTION_ITEM_REQUIRED; sai questionItemId -> 422 QUESTION_ITEM_INVALID
        var missingItemAuth = await authHandler.Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(fx.Student.Id, fx.Ticket.Id, fx.Q1StimulusMulti.Id, 0, null, deviceId, token, fx.StartUtc.AddSeconds(20), null), default);
        missingItemAuth.IsSuccess.Should().BeFalse();
        missingItemAuth.Error.Should().Contain("QUESTION_ITEM_REQUIRED");

        var invalidItemAuth = await authHandler.Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(fx.Student.Id, fx.Ticket.Id, fx.Q1StimulusMulti.Id, 0, null, deviceId, token, fx.StartUtc.AddSeconds(20), Guid.NewGuid()), default);
        invalidItemAuth.IsSuccess.Should().BeFalse();
        invalidItemAuth.Error.Should().Contain("QUESTION_ITEM_INVALID");

        // 2. Cấp URL upload cho Q1 Item 2 -> key tách _Q01_I02_F0.webm
        var item2Auth = await authHandler.Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(fx.Student.Id, fx.Ticket.Id, fx.Q1StimulusMulti.Id, 0, null, deviceId, token, fx.StartUtc.AddSeconds(20), fx.Q1Item2.Id), default);
        item2Auth.IsSuccess.Should().BeTrue(item2Auth.Error);
        item2Auth.Value.ObjectKey.Should().EndWith("_Q01_I02_F0.webm");

        // Nộp câu con 2
        var submitItem2 = await submitAnsHandler.Handle(
            new SubmitOfficialQuestionAnswerCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Q1StimulusMulti.Id, 0, null,
                item2Auth.Value.ObjectKey, ValidSha256Hex,
                "Giải pháp dùng queue và circuit breaker", "Giải pháp dùng queue và circuit breaker",
                null, 25, false, deviceId, token, fx.Q1Item2.Id), default);
        submitItem2.IsSuccess.Should().BeTrue(submitItem2.Error);
        submitItem2.Value.QuestionItemId.Should().Be(fx.Q1Item2.Id);
        var accepted = await fx.Db.ExamQuestionSubmissions.SingleAsync(s => s.Id == submitItem2.Value.SubmissionId);
        accepted.RecordingFinalized.Should().BeTrue();
        fx.Db.Set<RecordingTake>().Should().BeEmpty();
        fx.Db.PendingRecordingDeletions.Any(x => x.ObjectKey == item2Auth.Value.ObjectKey).Should().BeFalse();

        // 3. TEXT_RUBRIC: tạo draft rồi nộp trực tiếp KHÔNG gọi R2 (AudioObjectKey = null) -> promote draft -> pending
        var draftSave = await new SaveWritingDraftCommandHandler(fx.Db, clock)
            .Handle(new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Draft essay body", 1, 20, null, deviceId, token), default);
        draftSave.IsSuccess.Should().BeTrue(draftSave.Error);

        // Kiểm tra GetOfficialExamSubmissionStatus KHÔNG đếm 'draft' vào TotalSubmissions trước khi chốt
        var statusBeforeSubmit = await new GetOfficialExamSubmissionStatusQueryHandler(fx.Db)
            .Handle(new GetOfficialExamSubmissionStatusQuery(fx.Student.Id, fx.Ticket.Id), default);
        statusBeforeSubmit.IsSuccess.Should().BeTrue();
        statusBeforeSubmit.Value.TotalSubmissions.Should().Be(1);
        statusBeforeSubmit.Value.RequiredAnswers.Should().BeNull();

        var r2CallsBeforeText = storage.MetadataCalls + storage.ShaVerifyCalls;
        var submitWriting = await submitAnsHandler.Handle(
            new SubmitOfficialQuestionAnswerCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, 0, null,
                null, null, null, null, null, 40, false, deviceId, token,
                QuestionItemId: null, WrittenAnswerText: "Final promoted essay body", DraftVersion: 2), default);
        submitWriting.IsSuccess.Should().BeTrue(submitWriting.Error);
        submitWriting.Value.AudioObjectKey.Should().BeNull();
        submitWriting.Value.WrittenAnswerText.Should().Be("Final promoted essay body");
        (storage.MetadataCalls + storage.ShaVerifyCalls).Should().Be(r2CallsBeforeText);

        // 4. Kiểm chứng khóa v3 cho câu đơn (questionItemId == null) vẫn giữ đúng _Q03.webm và _Q03_FU1.webm
        var legacyKey = OfficialExamAudioObjectKey.CreateForQuestion(fx.Shift.Id, fx.Ticket.Id, fx.Ticket.SeatNumber, fx.Student.StudentCode!, 3, 0);
        legacyKey.Should().EndWith("_Q03.webm");
        var legacyFollowUpKey = OfficialExamAudioObjectKey.CreateForQuestion(fx.Shift.Id, fx.Ticket.Id, fx.Ticket.SeatNumber, fx.Student.StudentCode!, 3, 1);
        legacyFollowUpKey.Should().EndWith("_Q03_FU1.webm");

        // 5. SubmitOfficialExam (FinalizePerTurn) -> tự bổ sung câu con/câu đơn còn thiếu và đóng mọi SectionStates & SlotStates với EXAM_SUBMITTED
        var finalizeRes = await new SubmitOfficialExamCommandHandler(fx.Db)
            .Handle(new SubmitOfficialExamCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", null, deviceId, token, FinalizePerTurn: true), default);
        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);
        finalizeRes.Value.SubmissionCount.Should().Be(5); // Q1Item1 (trống) + Q1Item2 (đã nộp) + Q2Writing + Q3 (trống) + Q4 (trống)

        var getStatus = new GetOfficialExamSubmissionStatusQueryHandler(fx.Db);
        var after = await getStatus.Handle(new(fx.Student.Id, fx.Ticket.Id), default);
        after.Value.ExamConfigVersion.Should().NotBeNullOrEmpty();
        after.Value.RequiredAnswers.Should().HaveCount(5);
        after.Value.RequiredAnswers!.Should().ContainSingle(a => a.QuestionItemId == fx.Q1Item2.Id &&
            a.SubmissionId == accepted.Id && a.Sha256 == ValidSha256Hex && a.State == "RECEIVED");
        after.Value.RequiredAnswers!.Should().ContainSingle(a => a.QuestionId == fx.Q2Writing.Id &&
            a.Sha256 == RecoveryGate.WritingHash("Final promoted essay body"));
        after.Value.RequiredAnswers!.Count(a => a.State == "UNANSWERED").Should().Be(3);
        (await getStatus.Handle(new(Guid.NewGuid(), fx.Ticket.Id), default)).IsSuccess.Should().BeFalse();

        foreach (var terminalStatus in new[] { ExamTicketStatus.Audited, ExamTicketStatus.Locked })
        {
            var terminalTicket = await fx.Db.StudentExamTickets.SingleAsync(t => t.Id == fx.Ticket.Id);
            terminalTicket.Status = terminalStatus;
            await fx.Db.SaveChangesAsync();

            var terminal = await getStatus.Handle(new(fx.Student.Id, fx.Ticket.Id), default);
            terminal.IsSuccess.Should().BeTrue(terminal.Error);
            terminal.Value.RequiredAnswers.Should().HaveCount(5);
        }

        var slotStatesAfterSubmit = await fx.Db.TicketSlotStates.AsNoTracking().Where(s => s.TicketId == fx.Ticket.Id).ToListAsync();
        slotStatesAfterSubmit.Should().NotBeEmpty();
        slotStatesAfterSubmit.Should().OnlyContain(s => s.Status == TicketSlotStatus.Completed && s.CompletionReason == SlotCompletionReason.ExamSubmitted);

        // 6. LockExamTicket trên vé đã AI_GRADED cũng đóng mọi SectionStates/SlotStates còn mở với TICKET_LOCKED
        var fxLock = await SeedV4FixtureAsync(sec1StrictTimers: true);
        await using var _2 = fxLock.Db;
        var checkInLock = await new CheckInExamTicketCommandHandler(fxLock.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fxLock.Student.Id, fxLock.Ticket.Id, "127.0.0.1", fxLock.StartUtc, "BYOD-V4-LOCK-0008", "4.1.0"), default);
        checkInLock.IsSuccess.Should().BeTrue();
        var trackedTicket = await fxLock.Db.StudentExamTickets.SingleAsync(t => t.Id == fxLock.Ticket.Id);
        trackedTicket.Status = ExamTicketStatus.AiGraded;
        var trackedShift = await fxLock.Db.RealExamSessionShifts.SingleAsync(s => s.Id == fxLock.Shift.Id);
        trackedShift.Status = ExamShiftWindow.Completed;
        trackedShift.EndTime = DateTime.UtcNow.AddMinutes(-10);
        fxLock.Db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = fxLock.Ticket.Id,
            ExamQuestionId = fxLock.Q3OralStandard.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            GradingStatus = "ai_graded",
            AiScore = 8.5m,
            FinalScore = 8.5m,
            SubmittedAt = fxLock.StartUtc
        });
        await fxLock.Db.SaveChangesAsync();

        var lockRes = await new LockExamTicketCommandHandler(fxLock.Db)
            .Handle(new LockExamTicketCommand(fxLock.Lecturer.Id, fxLock.Ticket.Id), default);
        lockRes.IsSuccess.Should().BeTrue(lockRes.Error);
        var slotStatesAfterLock = await fxLock.Db.TicketSlotStates.AsNoTracking().Where(s => s.TicketId == fxLock.Ticket.Id).ToListAsync();
        slotStatesAfterLock.Should().OnlyContain(s => s.Status == TicketSlotStatus.Completed && s.CompletionReason == SlotCompletionReason.TicketLocked);
    }

    [Fact(DisplayName = "V4K-08: RFC 7807 ProblemDetails trên 3 Controllers gắn đúng extensions[errorCode], currentDraftVersion, type URI & tương thích PR6-CTRL-01")]
    public async Task Controllers_ProblemDetails_MapsV4ErrorCodes_AndPreservesV3Fallback()
    {
        var sender = new Mock<ISender>();
        var actorId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();
        var slotId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        static ControllerContext BuildContext(Guid userId, string role) => new()
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(
                [
                    new Claim("sub", userId.ToString()),
                    new Claim(ClaimTypes.Role, role)
                ], "test"))
            }
        };

        var kioskController = new OfficialExamKioskController(sender.Object)
        {
            ControllerContext = BuildContext(actorId, UserRole.Student)
        };

        // 1. AUDIO_PLAY_LIMIT_EXCEEDED -> 409 + type + extensions["errorCode"]
        sender.Setup(s => s.Send(It.IsAny<ConsumeSlotAudioPlayCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.AudioPlayLimitExceeded));
        var playAction = await kioskController.ConsumeSlotAudioPlay(ticketId, slotId);
        var playProblem = playAction.Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        playProblem.Status.Should().Be(StatusCodes.Status409Conflict);
        playProblem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/audio-play-limit-exceeded");
        playProblem.Extensions["errorCode"].Should().Be("AUDIO_PLAY_LIMIT_EXCEEDED");
        playProblem.Detail.Should().NotContain("AUDIO_PLAY_LIMIT_EXCEEDED");
        playProblem.Detail.Should().StartWith("Đã hết số lượt nghe");

        // 2. STALE_DRAFT_VERSION -> 409 + type + extensions["errorCode"] + extensions["currentDraftVersion"] == 4 + Detail sạch không dính mã lỗi máy
        sender.Setup(s => s.Send(It.IsAny<SaveWritingDraftCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.BuildStaleDraftVersionError(2, 4)));
        var draftAction = await kioskController.SaveWritingDraft(ticketId, questionId, new SaveWritingDraftRequest { DraftVersion = 2, WrittenAnswerText = "stale" });
        var draftProblem = draftAction.Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        draftProblem.Status.Should().Be(StatusCodes.Status409Conflict);
        draftProblem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/stale-draft-version");
        draftProblem.Extensions["errorCode"].Should().Be("STALE_DRAFT_VERSION");
        draftProblem.Extensions["currentDraftVersion"].Should().Be(4);
        draftProblem.Detail.Should().NotContain("[currentDraftVersion=");
        draftProblem.Detail.Should().NotContain("STALE_DRAFT_VERSION");
        draftProblem.Detail.Should().StartWith("Phiên bản bản nháp");

        // 3. PR6-CTRL-01 tương thích ngược: DeviceIdInvalid (chỉ có BAD_REQUEST:, không có machine code) giữ nguyên fallback URI
        sender.Setup(s => s.Send(It.IsAny<KioskHeartbeatCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<KioskHeartbeatResponse>.Failure(OfficialExamErrors.DeviceIdInvalid));
        var hbAction = await kioskController.Heartbeat(ticketId);
        var hbProblem = hbAction.Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        hbProblem.Status.Should().Be(StatusCodes.Status400BadRequest);
        hbProblem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/official-exam-kiosk-400");

        // 4. OfficialExamSubmissionsController: SLOT_LOCKED -> 409 + errorCode + Detail sạch không dính mã lỗi máy
        var subController = new OfficialExamSubmissionsController(sender.Object)
        {
            ControllerContext = BuildContext(actorId, UserRole.Student)
        };
        sender.Setup(s => s.Send(It.IsAny<SubmitOfficialQuestionAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SlotLocked));
        var subAction = await subController.SubmitQuestionAnswer(ticketId, questionId, new SubmitOfficialQuestionAnswerRequest { WrittenAnswerText = "late" });
        var subProblem = subAction.Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        subProblem.Status.Should().Be(StatusCodes.Status409Conflict);
        subProblem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/slot-locked");
        subProblem.Extensions["errorCode"].Should().Be("SLOT_LOCKED");
        subProblem.Detail.Should().NotContain("SLOT_LOCKED");
        subProblem.Detail.Should().StartWith("Vị trí câu hỏi");

        // 5. OfficialExamsController.CreateExamSet: "UNPROCESSABLE:SUB_ITEMS_COUNT_OUT_OF_RANGE: <msg>" -> 422 + errorCode + type
        var officialController = new OfficialExamsController(sender.Object)
        {
            ControllerContext = BuildContext(actorId, UserRole.Lecturer)
        };
        sender.Setup(s => s.Send(It.IsAny<CreateExamSetCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<ExamSetDto>.Failure("UNPROCESSABLE:SUB_ITEMS_COUNT_OUT_OF_RANGE: Số câu hỏi con phải từ 2 đến 3."));
        var createSetAction = await officialController.CreateExamSet(new CreateExamSetRequest
        {
            StructureId = Guid.NewGuid(),
            CourseId = Guid.NewGuid(),
            SetCode = "SET-V4",
            QuestionIds = []
        });
        var createSetObj = createSetAction.Should().BeOfType<ObjectResult>().Subject;
        createSetObj.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);
        var createSetProblem = createSetObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        createSetProblem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/sub-items-count-out-of-range");
        createSetProblem.Extensions["errorCode"].Should().Be("SUB_ITEMS_COUNT_OUT_OF_RANGE");
        createSetProblem.Detail.Should().Be("Số câu hỏi con phải từ 2 đến 3.");
    }

    [Fact(DisplayName = "V4K-09: GenerateOfficialExamFollowUp bị chặn bởi đồng hồ Slot cứng (còn < 15s hoặc COMPLETED), giải phóng job và 0 gọi AI")]
    public async Task GenerateFollowUp_BlockedByStrictSlotClock_ReleasesJobAndSkipsAi()
    {
        var fx = await SeedV4FixtureAsync(
            sec1StrictTimers: true,
            sec1DurationMinutes: 5,
            slot1ADurationSeconds: 90,
            slot1BDurationSeconds: 90);
        await using var _ = fx.Db;

        var deviceId = "BYOD-V4-FU-SLOT-009";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;

        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = fx.Ticket.Id,
            ExamQuestionId = fx.Q1StimulusMulti.Id,
            QuestionItemId = fx.Q1Item1.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            TranscriptWhisper = "Hệ thống bị nghẽn tại kết nối cơ sở dữ liệu khi tải tăng cao.",
            GradingStatus = "pending",
            SubmittedAt = DateTime.UtcNow
        };
        var deferredJob = new GradingJob
        {
            Id = Guid.NewGuid(),
            SubmissionId = sub.Id,
            Status = "pending",
            NextAttemptAt = DateTime.UtcNow.AddMinutes(5),
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        fx.Db.ExamQuestionSubmissions.Add(sub);
        fx.Db.GradingJobs.Add(deferredJob);

        // Section 1 vẫn còn ~5 phút, NHƯNG Slot 1A chỉ còn 10s (< 15s cutoff) -> phải cắt follow-up và mở khóa deferred job!
        var slot1AState = await fx.Db.TicketSlotStates.SingleAsync(s => s.TicketId == fx.Ticket.Id && s.SlotId == fx.Slot1A.Id);
        slot1AState.DeadlineUtc = DateTime.UtcNow.AddSeconds(10);
        await fx.Db.SaveChangesAsync();

        var aiMock = new Mock<IAiGradingService>(MockBehavior.Strict);
        var handler = new GenerateOfficialExamFollowUpCommandHandler(fx.Db, aiMock.Object);

        var cutoffResult = await handler.Handle(
            new GenerateOfficialExamFollowUpCommand(fx.Student.Id, fx.Ticket.Id, sub.Id, deviceId, token),
            default);
        cutoffResult.IsSuccess.Should().BeTrue(cutoffResult.Error);
        cutoffResult.Value.HasMoreFollowUp.Should().BeFalse();
        cutoffResult.Value.FollowUpPrompt.Should().BeNull();
        aiMock.Verify(s => s.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Never);

        var releasedJob = await fx.Db.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == deferredJob.Id);
        releasedJob.NextAttemptAt.Should().NotBeNull();
        releasedJob.NextAttemptAt!.Value.Should().BeOnOrBefore(DateTime.UtcNow.AddSeconds(2));

        // Slot 1A đã COMPLETED -> tiếp tục chặn follow-up, 0 gọi AI
        slot1AState.Status = TicketSlotStatus.Completed;
        slot1AState.CompletedAt = DateTime.UtcNow;
        slot1AState.CompletionReason = SlotCompletionReason.ManualNext;
        await fx.Db.SaveChangesAsync();

        var completedSlotResult = await handler.Handle(
            new GenerateOfficialExamFollowUpCommand(fx.Student.Id, fx.Ticket.Id, sub.Id, deviceId, token),
            default);
        completedSlotResult.IsSuccess.Should().BeTrue(completedSlotResult.Error);
        completedSlotResult.Value.HasMoreFollowUp.Should().BeFalse();
        aiMock.Verify(s => s.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact(DisplayName = "V4K-10: GenerateOfficialExamFollowUp tách ngữ cảnh theo QuestionItemId và nạp ExamQuestionItem vào IAiGradingService")]
    public async Task GenerateFollowUp_IsolatesQuestionItemContext_AndInjectsSubItemIntoAiRequest()
    {
        var fx = await SeedV4FixtureAsync(
            sec1StrictTimers: true,
            sec1DurationMinutes: 5,
            slot1ADurationSeconds: 120,
            slot1BDurationSeconds: 120);
        await using var _ = fx.Db;

        var deviceId = "BYOD-V4-FU-ITEM-010";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;

        var item1Sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = fx.Ticket.Id,
            ExamQuestionId = fx.Q1StimulusMulti.Id,
            QuestionItemId = fx.Q1Item1.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            TranscriptWhisper = "ITEM1_ONLY_TRANSCRIPT_DO_NOT_LEAK",
            GeneratedFollowUpPrompt = "ITEM1_ONLY_FOLLOWUP_PROMPT_DO_NOT_LEAK?",
            GradingStatus = "pending",
            SubmittedAt = DateTime.UtcNow.AddSeconds(-10)
        };
        var item2Sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = fx.Ticket.Id,
            ExamQuestionId = fx.Q1StimulusMulti.Id,
            QuestionItemId = fx.Q1Item2.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            TranscriptWhisper = "Đề xuất sử dụng hàng đợi bất đồng bộ kết hợp circuit breaker để bảo vệ dịch vụ hạ nguồn khỏi quá tải.",
            GradingStatus = "pending",
            SubmittedAt = DateTime.UtcNow
        };
        fx.Db.ExamQuestionSubmissions.AddRange(item1Sub, item2Sub);
        await fx.Db.SaveChangesAsync();

        AiGradingRequest? capturedRequest = null;
        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(s => s.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Callback<AiGradingRequest, CancellationToken>((req, _) => capturedRequest = req)
            .ReturnsAsync(new AiGradingResult
            {
                Score = 7.5m,
                ConfidenceScore = 0.92m,
                IsSuspicious = false,
                FollowUpPrompt = "Cơ chế circuit breaker nên cấu hình ngưỡng mở mạch và trạng thái half-open như thế nào khi dịch vụ hạ nguồn phục hồi?"
            });

        var handler = new GenerateOfficialExamFollowUpCommandHandler(fx.Db, aiMock.Object);
        var res = await handler.Handle(
            new GenerateOfficialExamFollowUpCommand(fx.Student.Id, fx.Ticket.Id, item2Sub.Id, deviceId, token),
            default);

        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value.HasMoreFollowUp.Should().BeTrue();
        res.Value.FollowUpPrompt.Should().NotBeNullOrWhiteSpace();

        capturedRequest.Should().NotBeNull();
        capturedRequest!.PreviousFollowUpPrompts.Should().NotContain("ITEM1_ONLY_FOLLOWUP_PROMPT_DO_NOT_LEAK?");
        capturedRequest.OriginalAnswerTranscript.Should().NotContain("ITEM1_ONLY_TRANSCRIPT_DO_NOT_LEAK");
        capturedRequest.QuestionContent.Should().Contain(fx.Q1Item2.PromptText);
        capturedRequest.SampleAnswer.Should().Contain(fx.Q1Item2.ExpectedAnswer!);
        capturedRequest.SampleAnswer.Should().Contain(fx.Q1Item2.ScoringNotes!);
    }

    [Fact(DisplayName = "V4K-11: SaveWritingDraft từ chối 409 SubmissionAlreadyExists khi bài đã nộp (GradingStatus == pending) dù draftVersion trùng")]
    public async Task SaveWritingDraft_RejectsWithConflict_AfterSubmissionEvenWhenDraftVersionMatches()
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: false, sec1AllowSlotCarryOver: false, sec2StrictTimers: false, sec2AllowSlotCarryOver: false);
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(10), TimeSpan.Zero));
        var storage = new StubStorageService(clock);
        var deviceId = "BYOD-V4-DRAFT-SUB-011";

        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator(), storage)
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        var token = checkIn.Value.ActiveSessionToken!;

        var draftHandler = new SaveWritingDraftCommandHandler(fx.Db, clock);
        var v1 = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Initial draft essay", 1, 15, null, deviceId, token),
            default);
        v1.IsSuccess.Should().BeTrue(v1.Error);

        var collision = await new SubmitOfficialQuestionAnswerCommandHandler(fx.Db, storage, clock)
            .Handle(new SubmitOfficialQuestionAnswerCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, 0, null,
                null, null, null, null, null, 25, false, deviceId, token,
                QuestionItemId: null, WrittenAnswerText: "Different essay", DraftVersion: 1), default);
        collision.Error.Should().Contain("DRAFT_CONTENT_CONFLICT");

        // Nộp chính thức câu viết -> GradingStatus chuyển từ 'draft' sang 'pending' với DraftVersion = 1
        var submitRes = await new SubmitOfficialQuestionAnswerCommandHandler(fx.Db, storage, clock)
            .Handle(new SubmitOfficialQuestionAnswerCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, 0, null,
                null, null, null, null, null, 25, false, deviceId, token,
                QuestionItemId: null, WrittenAnswerText: "Initial draft essay", DraftVersion: 1), default);
        submitRes.IsSuccess.Should().BeTrue(submitRes.Error);

        // Auto-save trễ gửi lại đúng draftVersion == 1 PHẢI bị từ chối 409 SubmissionAlreadyExists (KHÔNG được trả 200 OK!)
        var lateSameVersion = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Initial draft essay", 1, 20, null, deviceId, token),
            default);
        lateSameVersion.IsSuccess.Should().BeFalse();
        lateSameVersion.Error.Should().Be(OfficialExamErrors.SubmissionAlreadyExists);

        // Auto-save trễ gửi draftVersion cao hơn (2) cũng bị từ chối 409 SubmissionAlreadyExists
        var lateHigherVersion = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Edited after submit", 2, 30, null, deviceId, token),
            default);
        lateHigherVersion.IsSuccess.Should().BeFalse();
        lateHigherVersion.Error.Should().Be(OfficialExamErrors.SubmissionAlreadyExists);
    }

    [Fact(DisplayName = "V4K-11B: Retry chốt Writing cùng nội dung trả submission cũ dù draftVersion cục bộ đã tăng")]
    public async Task SubmitWriting_IdempotentReplay_AcceptsSameTextWithNewerLocalDraftVersion()
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: false, sec1AllowSlotCarryOver: false, sec2StrictTimers: false, sec2AllowSlotCarryOver: false);
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(10), TimeSpan.Zero));
        var storage = new StubStorageService(clock);
        var deviceId = "BYOD-V4-WRITE-RETRY-11B";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator(), storage)
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        var token = checkIn.Value.ActiveSessionToken!;
        var handler = new SubmitOfficialQuestionAnswerCommandHandler(fx.Db, storage, clock);

        var first = await handler.Handle(new SubmitOfficialQuestionAnswerCommand(
            fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, 0, null,
            null, null, null, null, null, 25, false, deviceId, token,
            QuestionItemId: null, WrittenAnswerText: "Same final essay", DraftVersion: 1), default);
        var replay = await handler.Handle(new SubmitOfficialQuestionAnswerCommand(
            fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, 0, null,
            null, null, null, null, null, 30, false, deviceId, token,
            QuestionItemId: null, WrittenAnswerText: "Same final essay", DraftVersion: 2), default);

        first.IsSuccess.Should().BeTrue(first.Error);
        replay.IsSuccess.Should().BeTrue(replay.Error);
        replay.Value.SubmissionId.Should().Be(first.Value.SubmissionId);
    }

    [Fact(DisplayName = "V4K-12: TicketMediaPreCacheHelper Defense-in-Depth chặn ký key official-exams/, general/, khác môn và non-32-hex")]
    public async Task TicketMediaPreCacheHelper_RefusesToSignNonCourseScopedKeys()
    {
        var courseId = Guid.NewGuid();
        var otherCourseId = Guid.NewGuid();
        var storage = new StubStorageService();

        var validStimulusKey = $"exam-media/questions/{courseId:D}/aabbccddeeff00112233445566778899.mp3";
        var validTtsKey = $"exam-media/questions/{courseId:D}/11223344556677889900aabbccddeeff.webm";

        var qValidWithPoisonItem = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            AudioObjectKey = validStimulusKey,
            Items =
            [
                new ExamQuestionItem
                {
                    Id = Guid.NewGuid(),
                    OrderIndex = 1,
                    PromptText = "Valid item",
                    PromptTtsAudioKey = validTtsKey
                },
                new ExamQuestionItem
                {
                    Id = Guid.NewGuid(),
                    OrderIndex = 2,
                    PromptText = "Poisoned item targeting official-exams bucket prefix",
                    PromptTtsAudioKey = "official-exams/shift-1/ticket-1/01_SE180001.webm"
                }
            ]
        };
        var qCrossCourse = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            AudioObjectKey = $"exam-media/questions/{otherCourseId:D}/aabbccddeeff00112233445566778899.mp3"
        };
        var qGeneral = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            AudioObjectKey = "exam-media/questions/general/aabbccddeeff00112233445566778899.mp3"
        };
        var qOfficialExams = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            AudioObjectKey = "official-exams/shift-2/ticket-2/02_SE180002.webm"
        };
        var qInvalidName = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            AudioObjectKey = $"exam-media/questions/{courseId:D}/not-32-hex.mp3"
        };

        var examSetQuestions = new List<ExamSetQuestion>
        {
            new() { ExamQuestionId = qValidWithPoisonItem.Id, ExamQuestion = qValidWithPoisonItem, OrderIndex = 1 },
            new() { ExamQuestionId = qCrossCourse.Id, ExamQuestion = qCrossCourse, OrderIndex = 2 },
            new() { ExamQuestionId = qGeneral.Id, ExamQuestion = qGeneral, OrderIndex = 3 },
            new() { ExamQuestionId = qOfficialExams.Id, ExamQuestion = qOfficialExams, OrderIndex = 4 },
            new() { ExamQuestionId = qInvalidName.Id, ExamQuestion = qInvalidName, OrderIndex = 5 }
        };

        var bundle = await TicketMediaPreCacheHelper.BuildFromExamSetQuestionsAsync(storage, examSetQuestions, default);

        storage.DownloadPresignCalls.Should().Be(2);
        bundle.MediaPreCache.Should().HaveCount(2);
        bundle.MediaPreCache.Select(m => m.ObjectKey).Should().BeEquivalentTo(new[] { validStimulusKey, validTtsKey });
        bundle.QuestionAudioUrls.Should().ContainKey(qValidWithPoisonItem.Id);
        bundle.QuestionAudioUrls.Should().NotContainKey(qCrossCourse.Id);
        bundle.QuestionAudioUrls.Should().NotContainKey(qGeneral.Id);
        bundle.QuestionAudioUrls.Should().NotContainKey(qOfficialExams.Id);
        bundle.QuestionAudioUrls.Should().NotContainKey(qInvalidName.Id);
    }

    [Fact(DisplayName = "V4K-13: Check-in Lobby, mở ca và Heartbeat không khởi chạy clock trước điểm danh + Student /start")]
    public async Task LobbyCheckInAndHeartbeat_DoNotStartClocksBeforeAttendanceAndStudentStart()
    {
        // Nhánh A: SV check-in khi ca scheduled + chưa publish -> EO mở ca vẫn không khởi chạy clock.
        var fx = await SeedV4FixtureAsync(shiftPublished: false, ticketStarted: false);
        await using var _ = fx.Db;

        fx.Shift.Status = ExamShiftWindow.Scheduled;
        await fx.Db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc, TimeSpan.Zero));
        var storage = new StubStorageService(clock);
        var deviceA = "BYOD-V4-LOBBY-OPEN-013A";

        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator(), storage)
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceA, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        checkIn.Value.Status.Should().Be(ExamTicketStatus.Scheduled);
        checkIn.Value.SectionStates.Should().BeEmpty();
        checkIn.Value.SlotStates.Should().BeEmpty();
        checkIn.Value.MediaPreCache.Should().BeEmpty();

        var openRes = await new UpdateExamShiftStatusCommandHandler(fx.Db)
            .Handle(new UpdateExamShiftStatusCommand(fx.Officer.Id, UserRole.ExaminationOfficer, fx.Shift.Id, ExamShiftWindow.InProgress), default);
        openRes.IsSuccess.Should().BeTrue(openRes.Error);

        var secStatesAfterOpen = await fx.Db.TicketSectionStates.AsNoTracking()
            .Where(s => s.TicketId == fx.Ticket.Id)
            .OrderBy(s => s.SectionOrderIndex)
            .ToListAsync();
        secStatesAfterOpen.Should().BeEmpty();

        var slotStatesAfterOpen = await fx.Db.TicketSlotStates.AsNoTracking()
            .Where(s => s.TicketId == fx.Ticket.Id)
            .ToListAsync();
        slotStatesAfterOpen.Should().BeEmpty();

        var updatedTicket = await fx.Db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == fx.Ticket.Id);
        updatedTicket.ExamStartedAt.Should().BeNull();
        updatedTicket.ExamDeadlineUtc.Should().BeNull();

        // Nhánh B: Heartbeat của vé chưa được điểm danh/start cũng không được tự khởi chạy clock.
        var fxHb = await SeedV4FixtureAsync(shiftPublished: false, ticketStarted: false);
        await using var _2 = fxHb.Db;

        fxHb.Shift.Status = ExamShiftWindow.Scheduled;
        await fxHb.Db.SaveChangesAsync();

        var deviceB = "BYOD-V4-LOBBY-HB-013B";
        var checkInHb = await new CheckInExamTicketCommandHandler(fxHb.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fxHb.Student.Id, fxHb.Ticket.Id, "127.0.0.1", fxHb.StartUtc, deviceB, "4.1.0"), default);
        checkInHb.IsSuccess.Should().BeTrue(checkInHb.Error);
        checkInHb.Value.SectionStates.Should().BeEmpty();

        fxHb.Shift.Status = ExamShiftWindow.InProgress;
        fxHb.Shift.IsExamPublished = true;
        await fxHb.Db.SaveChangesAsync();

        var hbClock = new MutableTimeProvider(new DateTimeOffset(fxHb.StartUtc.AddSeconds(15), TimeSpan.Zero));
        var hbRes = await new KioskHeartbeatCommandHandler(fxHb.Db, hbClock)
            .Handle(new KioskHeartbeatCommand(fxHb.Student.Id, fxHb.Ticket.Id, deviceB, checkInHb.Value.ActiveSessionToken, "4.1.0", "127.0.0.1", 62, true, 1), default);
        hbRes.IsSuccess.Should().BeTrue(hbRes.Error);
        hbRes.Value.ActiveSectionId.Should().BeNull();
        hbRes.Value.ActiveSlotId.Should().BeNull();
        hbRes.Value.SectionStates.Should().BeEmpty();
        hbRes.Value.SlotStates.Should().BeEmpty();
    }

    [Fact(DisplayName = "V4K-14: KioskHeartbeat tự nộp bài khi ActiveSectionId == null (đã hoàn thành phần cuối bằng tay) nhưng quá ExamDeadlineUtc + 5s")]
    public async Task KioskHeartbeat_AutoSubmitsWhenNoActiveSection_PastExamDeadlineGrace()
    {
        var fx = await SeedV4FixtureAsync(
            sec1StrictTimers: false,
            sec1AllowSlotCarryOver: false,
            sec2StrictTimers: false,
            sec2AllowSlotCarryOver: false,
            sec1DurationMinutes: 2,
            sec2DurationMinutes: 2);
        await using var _ = fx.Db;

        var deviceId = "BYOD-V4-HB-FINAL-014";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(20), TimeSpan.Zero));
        var completeSectionHandler = new CompleteTicketSectionCommandHandler(fx.Db, clock);

        var done1 = await completeSectionHandler.Handle(
            new CompleteTicketSectionCommand(fx.Student.Id, fx.Ticket.Id, fx.Section1.Id, SectionCompletionReason.ManualNext, true, deviceId, token),
            default);
        done1.IsSuccess.Should().BeTrue(done1.Error);

        clock.Set(new DateTimeOffset(fx.StartUtc.AddSeconds(30), TimeSpan.Zero));
        var done2 = await completeSectionHandler.Handle(
            new CompleteTicketSectionCommand(fx.Student.Id, fx.Ticket.Id, fx.Section2.Id, SectionCompletionReason.ManualNext, true, deviceId, token),
            default);
        done2.IsSuccess.Should().BeTrue(done2.Error);
        done2.Value.ActiveSectionId.Should().BeNull();

        // Vé vẫn đang IN_PROGRESS với ActiveSectionId == null; quá ExamDeadlineUtc (+4p) + 6s grace -> Heartbeat phải auto-submit!
        clock.Set(new DateTimeOffset(fx.StartUtc.AddMinutes(4).AddSeconds(6), TimeSpan.Zero));
        var hbRes = await new KioskHeartbeatCommandHandler(fx.Db, clock)
            .Handle(new KioskHeartbeatCommand(fx.Student.Id, fx.Ticket.Id, deviceId, token, "4.1.0", "127.0.0.1", 60, true, 1), default);
        hbRes.IsSuccess.Should().BeTrue(hbRes.Error);
        hbRes.Value.TicketStatus.Should().Be(ExamTicketStatus.Submitted);
        hbRes.Value.ShouldTerminateExam.Should().BeTrue();

        var persistedTicket = await fx.Db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == fx.Ticket.Id);
        persistedTicket.Status.Should().Be(ExamTicketStatus.Submitted);
        persistedTicket.SubmittedAt.Should().NotBeNull();
    }

    [Fact(DisplayName = "V4K-15: ConsumeSlotAudioPlay không bao giờ lazy-create AllocatedSeconds == null trên Section HasStrictSlotTimers = true")]
    public async Task ConsumeSlotAudioPlay_StrictSectionMissingSlotStates_ReinitializesStrictAndRejectsFutureSlot()
    {
        var fx = await SeedV4FixtureAsync(
            sec1StrictTimers: true,
            slot1ADurationSeconds: 60,
            slot1BDurationSeconds: 60,
            slot1AMaxAudioPlays: 2,
            configureBeforeSave: (slot1B, q2, course, _) =>
            {
                slot1B.MaxAudioPlays = 2;
                q2.AudioObjectKey = $"exam-media/questions/{course.Id:D}/00000000000000000000000000000009.mp3";
            });
        await using var _ = fx.Db;

        var deviceId = "BYOD-V4-AUDIO-STRICT-015";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;

        // Mô phỏng dữ liệu thiếu toàn bộ TicketSlotStates dù Section1 bật HasStrictSlotTimers = true
        var existingSlots = await fx.Db.TicketSlotStates.Where(s => s.TicketId == fx.Ticket.Id).ToListAsync();
        fx.Db.TicketSlotStates.RemoveRange(existingSlots);
        await fx.Db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(16), TimeSpan.Zero));
        var handler = new ConsumeSlotAudioPlayCommandHandler(fx.Db, clock);

        // Gọi vào Slot 1B (chưa tới lượt) PHẢI trả 409 SLOT_LOCKED và KHÔNG tạo hàng AllocatedSeconds == null
        var futurePlay = await handler.Handle(
            new ConsumeSlotAudioPlayCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1B.Id, Guid.NewGuid(), deviceId, token),
            default);
        futurePlay.IsSuccess.Should().BeFalse();
        futurePlay.Error.Should().Contain("SLOT_LOCKED");

        var rebuiltSlots = await fx.Db.TicketSlotStates.AsNoTracking()
            .Where(s => s.TicketId == fx.Ticket.Id)
            .ToListAsync();
        rebuiltSlots.Should().HaveCount(4);
        rebuiltSlots.Should().OnlyContain(s => s.AllocatedSeconds.HasValue && s.AllocatedSeconds.Value > 0);
        rebuiltSlots.Single(s => s.SlotId == fx.Slot1A.Id).Status.Should().Be(TicketSlotStatus.InProgress);
        rebuiltSlots.Single(s => s.SlotId == fx.Slot1B.Id).Status.Should().Be(TicketSlotStatus.NotStarted);

        // Gọi vào Slot 1A (đang active) thành công với AudioPlayCount == 1 và giữ nguyên AllocatedSeconds == 60
        var activePlay = await handler.Handle(
            new ConsumeSlotAudioPlayCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, Guid.NewGuid(), deviceId, token),
            default);
        activePlay.IsSuccess.Should().BeTrue(activePlay.Error);
        activePlay.Value.AudioPlayCount.Should().Be(1);
    }

    [Fact(DisplayName = "V4K-16: Multi-item TEXT_WRITING tách SavedWritingDraft trên từng item + IsSubmitted, chặn lộ SubmittedQuestionItemIds và điền FollowUps.QuestionItemId")]
    public async Task WorkstationQueries_MultiItemWritingDrafts_FollowUpItemId_AndSubmittedItemIdsGating()
    {
        ExamQuestionItem wItem1 = null!;
        ExamQuestionItem wItem2 = null!;
        var fx = await SeedV4FixtureAsync(
            sec1StrictTimers: false,
            sec1AllowSlotCarryOver: false,
            sec2StrictTimers: false,
            sec2AllowSlotCarryOver: false,
            configureBeforeSave: (slot1B, q2, _, db) =>
            {
                wItem1 = new ExamQuestionItem
                {
                    Id = Guid.NewGuid(),
                    ExamQuestionId = q2.Id,
                    OrderIndex = 1,
                    PromptText = "Phần viết 1: Phân tích nguyên lý SOLID.",
                    InternalWeight = 1.00m
                };
                wItem2 = new ExamQuestionItem
                {
                    Id = Guid.NewGuid(),
                    ExamQuestionId = q2.Id,
                    OrderIndex = 2,
                    PromptText = "Phần viết 2: Minh họa bằng Dependency Inversion.",
                    InternalWeight = 1.00m
                };
                slot1B.MinSubItems = 2;
                slot1B.MaxSubItems = 2;
                db.ExamQuestionItems.AddRange(wItem1, wItem2);
            });
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(10), TimeSpan.Zero));
        var storage = new StubStorageService(clock);
        var deviceId = "BYOD-V4-MULTI-WRITE-016";

        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator(), storage)
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;

        var draftHandler = new SaveWritingDraftCommandHandler(fx.Db, clock);
        var saveItem1 = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, wItem1.Id, "Draft writing item 1", 5, 45, null, deviceId, token),
            default);
        saveItem1.IsSuccess.Should().BeTrue(saveItem1.Error);

        var saveItem2 = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, wItem2.Id, "Draft writing item 2", 2, 30, null, deviceId, token),
            default);
        saveItem2.IsSuccess.Should().BeTrue(saveItem2.Error);

        // Nộp chính thức item 1 (GradingStatus -> pending, DraftVersion = 6), giữ nguyên item 2 ở trạng thái 'draft'
        var submitItem1 = await new SubmitOfficialQuestionAnswerCommandHandler(fx.Db, storage, clock)
            .Handle(new SubmitOfficialQuestionAnswerCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, 0, null,
                null, null, null, null, null, 55, false, deviceId, token,
                QuestionItemId: wItem1.Id, WrittenAnswerText: "Final submitted writing item 1", DraftVersion: 6), default);
        submitItem1.IsSuccess.Should().BeTrue(submitItem1.Error);

        // Thêm 1 bài nộp chính cho Q1Item1 và 1 follow-up gắn Q1Item2
        fx.Db.ExamQuestionSubmissions.AddRange(
            new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = fx.Ticket.Id,
                ExamQuestionId = fx.Q1StimulusMulti.Id,
                QuestionItemId = fx.Q1Item1.Id,
                IsFollowUp = false,
                FollowUpIndex = 0,
                TranscriptWhisper = "Trả lời câu con 1",
                AudioObjectKey = "official-exams/item1-016.webm",
                AudioVerifiedAt = fx.StartUtc.AddSeconds(20),
                GradingStatus = "pending",
                SubmittedAt = fx.StartUtc.AddSeconds(20)
            },
            new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = fx.Ticket.Id,
                ExamQuestionId = fx.Q1StimulusMulti.Id,
                QuestionItemId = fx.Q1Item2.Id,
                IsFollowUp = true,
                FollowUpIndex = 1,
                GeneratedFollowUpPrompt = "Câu hỏi phụ riêng cho item 2?",
                TranscriptWhisper = "Trả lời câu hỏi phụ item 2",
                GradingStatus = "pending",
                SubmittedAt = fx.StartUtc.AddSeconds(25)
            });
        await fx.Db.SaveChangesAsync();

        // 1. Có token hợp lệ -> đổ đúng SavedWritingDraft trên từng item, IsSubmitted chính xác, FollowUps.QuestionItemId đầy đủ
        var current = await new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage)
            .Handle(new GetMyWorkstationTicketQuery(fx.Student.Id, "127.0.0.1", fx.StartUtc.AddSeconds(30), deviceId, token), default);
        current.IsSuccess.Should().BeTrue(current.Error);

        var q2Dto = current.Value.Questions!.Single(q => q.QuestionId == fx.Q2Writing.Id);
        q2Dto.SavedWritingDraft.Should().BeNull();
        q2Dto.Items.Should().HaveCount(2);

        var item1Dto = q2Dto.Items!.Single(i => i.Id == wItem1.Id);
        item1Dto.SavedWritingDraft.Should().NotBeNull();
        item1Dto.SavedWritingDraft!.DraftVersion.Should().Be(6);
        item1Dto.SavedWritingDraft.QuestionItemId.Should().Be(wItem1.Id);
        item1Dto.SavedWritingDraft.IsSubmitted.Should().BeTrue();
        item1Dto.SavedWritingDraft.IsFinalized.Should().BeTrue();

        var item2Dto = q2Dto.Items!.Single(i => i.Id == wItem2.Id);
        item2Dto.SavedWritingDraft.Should().NotBeNull();
        item2Dto.SavedWritingDraft!.DraftVersion.Should().Be(2);
        item2Dto.SavedWritingDraft.QuestionItemId.Should().Be(wItem2.Id);
        item2Dto.SavedWritingDraft.IsSubmitted.Should().BeFalse();
        item2Dto.SavedWritingDraft.IsFinalized.Should().BeFalse();

        current.Value.FollowUps!.Should().Contain(f => f.QuestionItemId == fx.Q1Item2.Id);
        current.Value.SubmittedQuestionItemIds.Should().BeEquivalentTo(new[] { fx.Q1Item1.Id, wItem1.Id });

        var state = await new GetOfficialExamTicketStateQueryHandler(fx.Db)
            .Handle(new GetOfficialExamTicketStateQuery(fx.Student.Id, fx.Ticket.Id, deviceId, token), default);
        state.IsSuccess.Should().BeTrue(state.Error);
        state.Value.FollowUps!.Should().Contain(f => f.QuestionItemId == fx.Q1Item2.Id);
        state.Value.SubmittedQuestionItemIds.Should().BeEquivalentTo(new[] { fx.Q1Item1.Id, wItem1.Id });

        // 2. Thiếu X-Kiosk-Session-Token -> canExposeQuestions/canExposeFollowUps == false -> KHÔNG lộ SubmittedQuestionItemIds!
        var currentNoToken = await new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage)
            .Handle(new GetMyWorkstationTicketQuery(fx.Student.Id, "127.0.0.1", fx.StartUtc.AddSeconds(32), deviceId, null), default);
        currentNoToken.IsSuccess.Should().BeTrue(currentNoToken.Error);
        currentNoToken.Value.SubmittedQuestionItemIds.Should().BeEmpty();

        var stateNoToken = await new GetOfficialExamTicketStateQueryHandler(fx.Db)
            .Handle(new GetOfficialExamTicketStateQuery(fx.Student.Id, fx.Ticket.Id, deviceId, null), default);
        stateNoToken.IsSuccess.Should().BeTrue(stateNoToken.Error);
        stateNoToken.Value.SubmittedQuestionItemIds.Should().BeEmpty();
    }

    [Fact(DisplayName = "V4K-17: SuspendExamTicket đóng đồng bộ cả TicketSectionStates và TicketSlotStates bằng TICKET_LOCKED")]
    public async Task SuspendExamTicket_ClosesBothSectionStatesAndSlotStates_WithTicketLocked()
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: true);
        await using var _ = fx.Db;

        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, "BYOD-V4-SUSPEND-017", "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);

        var suspendRes = await new SuspendExamTicketCommandHandler(fx.Db, new MutableTimeProvider(fx.StartUtc.AddMinutes(1)))
            .Handle(new SuspendExamTicketCommand(
                fx.Officer.Id,
                fx.Ticket.Id,
                "Thí sinh cố tình sử dụng tài liệu giấy trái phép trong phòng thi.",
                BlurViolationCount: 4), default);
        suspendRes.IsSuccess.Should().BeTrue(suspendRes.Error);

        var sectionsAfterSuspend = await fx.Db.TicketSectionStates.AsNoTracking()
            .Where(s => s.TicketId == fx.Ticket.Id)
            .ToListAsync();
        sectionsAfterSuspend.Should().HaveCount(2);
        sectionsAfterSuspend.Should().OnlyContain(s =>
            s.Status == TicketSectionStatus.Completed && s.CompletionReason == SectionCompletionReason.TicketLocked);

        var slotsAfterSuspend = await fx.Db.TicketSlotStates.AsNoTracking()
            .Where(s => s.TicketId == fx.Ticket.Id)
            .ToListAsync();
        slotsAfterSuspend.Should().HaveCount(4);
        slotsAfterSuspend.Should().OnlyContain(s =>
            s.Status == TicketSlotStatus.Completed && s.CompletionReason == SlotCompletionReason.TicketLocked);
    }

    [Fact(DisplayName = "V4K-18: Đóng Slot/Section promote writing draft thành pending + đúng 1 GradingJob không trùng, và confirmUnanswered chặn Oral 'draft'/thiếu item")]
    public async Task CompleteSlotAndSection_PromotesWritingDraftsWithoutDuplicateJobs_AndGuardsOralDrafts()
    {
        // Nhánh A: CompleteTicketSlot (strict timer) -> chặn Oral 'draft', promote Writing draft, không nhân đôi GradingJob khi SubmitOfficialExam
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: true, slot1ADurationSeconds: 30, slot1BDurationSeconds: 60);
        await using var _ = fx.Db;

        var deviceA = "BYOD-V4-PROMOTE-SLOT-018A";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceA, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var tokenA = checkIn.Value.ActiveSessionToken!;

        // Oral có 2 câu con nhưng chỉ có bản 'draft' -> confirmUnanswered = false PHẢI báo UNANSWERED_QUESTIONS_IN_SLOT
        fx.Db.ExamQuestionSubmissions.AddRange(
            new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = fx.Ticket.Id,
                ExamQuestionId = fx.Q1StimulusMulti.Id,
                QuestionItemId = fx.Q1Item1.Id,
                IsFollowUp = false,
                FollowUpIndex = 0,
                GradingStatus = "draft",
                SubmittedAt = fx.StartUtc.AddSeconds(5)
            },
            new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = fx.Ticket.Id,
                ExamQuestionId = fx.Q1StimulusMulti.Id,
                QuestionItemId = fx.Q1Item2.Id,
                IsFollowUp = false,
                FollowUpIndex = 0,
                GradingStatus = "draft",
                SubmittedAt = fx.StartUtc.AddSeconds(6)
            });
        await fx.Db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(10), TimeSpan.Zero));
        var slotHandler = new CompleteTicketSlotCommandHandler(fx.Db, clock);

        var blockedOralDraft = await slotHandler.Handle(
            new CompleteTicketSlotCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, SlotCompletionReason.ManualNext, false, deviceA, tokenA),
            default);
        blockedOralDraft.IsSuccess.Should().BeFalse();
        blockedOralDraft.Error.Should().Contain("UNANSWERED_QUESTIONS_IN_SLOT");

        var done1A = await slotHandler.Handle(
            new CompleteTicketSlotCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, SlotCompletionReason.ManualNext, true, deviceA, tokenA),
            default);
        done1A.IsSuccess.Should().BeTrue(done1A.Error);

        // Lưu nháp bài viết cho Slot 1B rồi đóng Slot 1B -> promote draft -> pending + tạo đúng 1 GradingJob
        var draftRes = await new SaveWritingDraftCommandHandler(fx.Db, clock)
            .Handle(new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Essay draft ready for promotion", 1, 20, null, deviceA, tokenA), default);
        draftRes.IsSuccess.Should().BeTrue(draftRes.Error);

        var done1B = await slotHandler.Handle(
            new CompleteTicketSlotCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1B.Id, SlotCompletionReason.ManualNext, false, deviceA, tokenA),
            default);
        done1B.IsSuccess.Should().BeTrue(done1B.Error);

        var promotedSub = await fx.Db.ExamQuestionSubmissions.AsNoTracking()
            .SingleAsync(s => s.TicketId == fx.Ticket.Id && s.ExamQuestionId == fx.Q2Writing.Id);
        promotedSub.GradingStatus.Should().Be("pending");
        var jobsAfterSlotClose = await fx.Db.GradingJobs.AsNoTracking()
            .Where(j => j.SubmissionId == promotedSub.Id)
            .ToListAsync();
        jobsAfterSlotClose.Should().HaveCount(1);

        // Gọi SubmitOfficialExam sau đó KHÔNG được tạo trùng GradingJob cho câu viết đã promote
        var finalize = await new SubmitOfficialExamCommandHandler(fx.Db)
            .Handle(new SubmitOfficialExamCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", null, deviceA, tokenA, FinalizePerTurn: true), default);
        finalize.IsSuccess.Should().BeTrue(finalize.Error);

        var jobsAfterFinalize = await fx.Db.GradingJobs.AsNoTracking()
            .Where(j => j.SubmissionId == promotedSub.Id)
            .ToListAsync();
        jobsAfterFinalize.Should().HaveCount(1);

        // Nhánh B: CompleteTicketSection (non-strict Section) chặn thiếu item 2 với confirmUnanswered = false và promote draft khi đóng Section
        var fxSec = await SeedV4FixtureAsync(sec1StrictTimers: false, sec1AllowSlotCarryOver: false, sec2StrictTimers: false, sec2AllowSlotCarryOver: false);
        await using var _2 = fxSec.Db;

        var deviceB = "BYOD-V4-PROMOTE-SEC-018B";
        var checkInB = await new CheckInExamTicketCommandHandler(fxSec.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fxSec.Student.Id, fxSec.Ticket.Id, "127.0.0.1", fxSec.StartUtc, deviceB, "4.1.0"), default);
        checkInB.IsSuccess.Should().BeTrue(checkInB.Error);
        var tokenB = checkInB.Value.ActiveSessionToken!;

        fxSec.Db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = fxSec.Ticket.Id,
            ExamQuestionId = fxSec.Q1StimulusMulti.Id,
            QuestionItemId = fxSec.Q1Item1.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            GradingStatus = "pending",
            SubmittedAt = fxSec.StartUtc.AddSeconds(5)
        });
        await fxSec.Db.SaveChangesAsync();

        var clockB = new MutableTimeProvider(new DateTimeOffset(fxSec.StartUtc.AddSeconds(15), TimeSpan.Zero));
        var draftB = await new SaveWritingDraftCommandHandler(fxSec.Db, clockB)
            .Handle(new SaveWritingDraftCommand(fxSec.Student.Id, fxSec.Ticket.Id, fxSec.Q2Writing.Id, null, "Section 1 writing draft", 1, 18, null, deviceB, tokenB), default);
        draftB.IsSuccess.Should().BeTrue(draftB.Error);

        var secHandler = new CompleteTicketSectionCommandHandler(fxSec.Db, clockB);
        var blockedSec = await secHandler.Handle(
            new CompleteTicketSectionCommand(fxSec.Student.Id, fxSec.Ticket.Id, fxSec.Section1.Id, SectionCompletionReason.ManualNext, false, deviceB, tokenB),
            default);
        blockedSec.IsSuccess.Should().BeFalse();
        blockedSec.Error.Should().Contain("UNANSWERED_QUESTIONS_IN_SECTION");

        var doneSec = await secHandler.Handle(
            new CompleteTicketSectionCommand(fxSec.Student.Id, fxSec.Ticket.Id, fxSec.Section1.Id, SectionCompletionReason.ManualNext, true, deviceB, tokenB),
            default);
        doneSec.IsSuccess.Should().BeTrue(doneSec.Error);

        var promotedSecWriting = await fxSec.Db.ExamQuestionSubmissions.AsNoTracking()
            .SingleAsync(s => s.TicketId == fxSec.Ticket.Id && s.ExamQuestionId == fxSec.Q2Writing.Id);
        promotedSecWriting.GradingStatus.Should().Be("pending");
        (await fxSec.Db.GradingJobs.AsNoTracking().CountAsync(j => j.SubmissionId == promotedSecWriting.Id)).Should().Be(1);
    }

    [Fact(DisplayName = "V4K-19: TEXT_WRITING idempotent replay sau deadline+6s, SaveWritingDraft giữ Math.Max(TimeSpentSeconds), PreCache khóa Ordinal chữ thường")]
    public async Task WritingIdempotentReplayAfterGrace_MaxTimeSpent_AndStrictOrdinalAudioKey()
    {
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: true, slot1ADurationSeconds: 30, slot1BDurationSeconds: 60);
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(fx.StartUtc.AddSeconds(10), TimeSpan.Zero));
        var storage = new StubStorageService(clock);
        var deviceId = "BYOD-V4-IDEM-019";

        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator(), storage)
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;

        var done1A = await new CompleteTicketSlotCommandHandler(fx.Db, clock)
            .Handle(new CompleteTicketSlotCommand(fx.Student.Id, fx.Ticket.Id, fx.Slot1A.Id, SlotCompletionReason.ManualNext, true, deviceId, token), default);
        done1A.IsSuccess.Should().BeTrue(done1A.Error);
        var slot1BDeadline = done1A.Value.NextSlot!.DeadlineUtc!.Value;

        // 1. SaveWritingDraft bảo toàn Math.Max(TimeSpentSeconds) khi máy BYOD mới reset đồng hồ cục bộ
        var draftHandler = new SaveWritingDraftCommandHandler(fx.Db, clock);
        var v1 = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Draft version 1", 1, 120, null, deviceId, token),
            default);
        v1.IsSuccess.Should().BeTrue(v1.Error);

        var v2 = await draftHandler.Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, null, "Draft version 2 after BYOD swap", 2, 15, null, deviceId, token),
            default);
        v2.IsSuccess.Should().BeTrue(v2.Error);

        var persistedDraft = await fx.Db.ExamQuestionSubmissions.AsNoTracking()
            .SingleAsync(s => s.TicketId == fx.Ticket.Id && s.ExamQuestionId == fx.Q2Writing.Id);
        persistedDraft.TimeSpentSeconds.Should().Be(120);

        // M1: chốt trước hạn, từ chối thay đổi và cho phép gửi lại cùng nội dung sau hạn.
        var submitHandler = new SubmitOfficialQuestionAnswerCommandHandler(fx.Db, storage, clock);
        clock.Set(new DateTimeOffset(slot1BDeadline.AddSeconds(-1), TimeSpan.Zero));
        var submitCmd = new SubmitOfficialQuestionAnswerCommand(
            fx.Student.Id, fx.Ticket.Id, fx.Q2Writing.Id, 0, null,
            null, null, null, null, null, 130, false, deviceId, token,
            QuestionItemId: null, WrittenAnswerText: "Final writing answer", DraftVersion: 3);

        var firstSubmit = await submitHandler.Handle(submitCmd, default);
        firstSubmit.IsSuccess.Should().BeTrue(firstSubmit.Error);

        clock.Set(new DateTimeOffset(slot1BDeadline.AddSeconds(4), TimeSpan.Zero));
        var changed = await submitHandler.Handle(submitCmd with { WrittenAnswerText = "Late edit", DraftVersion = 4 }, default);
        changed.IsSuccess.Should().BeFalse();
        clock.Set(new DateTimeOffset(slot1BDeadline.AddSeconds(6), TimeSpan.Zero));
        var lateReplay = await submitHandler.Handle(submitCmd, default);
        lateReplay.IsSuccess.Should().BeTrue(lateReplay.Error);
        lateReplay.Value.SubmissionId.Should().Be(firstSubmit.Value.SubmissionId);

        // 3. TicketMediaPreCacheHelper thống nhất kiểm định Ordinal chữ thường với QuestionAuthoringV4Validator
        TicketMediaPreCacheHelper.IsCourseScopedQuestionAudioKey(
            $"EXAM-MEDIA/questions/{fx.Course.Id:D}/aabbccddeeff00112233445566778899.mp3",
            fx.Course.Id).Should().BeFalse();
        TicketMediaPreCacheHelper.IsCourseScopedQuestionAudioKey(
            $"exam-media/questions/{fx.Course.Id:D}/aabbccddeeff00112233445566778899.MP3",
            fx.Course.Id).Should().BeFalse();
        TicketMediaPreCacheHelper.IsCourseScopedQuestionAudioKey(
            $"exam-media/questions/{fx.Course.Id:D}/aabbccddeeff00112233445566778899.mp3",
            fx.Course.Id).Should().BeTrue();
    }

    [Fact(DisplayName = "V4K-20: Đồng nhất RFC 7807 ProblemDetails (404/409, cắt sạch — và mã lỗi máy, OverrideScore 409) trên cả 3 Controllers")]
    public async Task AllThreeOfficialExamControllers_ProblemDetails_ParityAndCleanDetail()
    {
        var sender = new Mock<ISender>();
        var actorId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();
        var sectionId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        static ControllerContext BuildContext(Guid userId, string role) => new()
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(
                [
                    new Claim("sub", userId.ToString()),
                    new Claim(ClaimTypes.Role, role)
                ], "test"))
            }
        };

        // 1. OfficialExamsController: OverrideScore CONFLICT -> 409; WorkflowProblem cắt sạch "—" và ánh xạ 404/409 đầy đủ
        var officialController = new OfficialExamsController(sender.Object)
        {
            ControllerContext = BuildContext(actorId, UserRole.Lecturer)
        };

        sender.Setup(s => s.Send(It.IsAny<OverrideExamScoreCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<OverrideExamScoreResponseDto>.Failure("CONFLICT: Điểm đang được cập nhật bởi phiên hậu kiểm khác."));
        var overrideAction = await officialController.OverrideScore(
            ticketId,
            new OverrideExamScoreRequest { AuditedScore = 8.0m, OverrideReason = "Lý do hậu kiểm đủ độ dài quy định." });
        var overrideProblem = overrideAction.Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        overrideProblem.Status.Should().Be(StatusCodes.Status409Conflict);

        sender.Setup(s => s.Send(It.IsAny<SubmitExamSetForReviewCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Failure(OfficialExamErrors.DeviceMismatch));
        var dmProblem = (await officialController.SubmitExamSetReview(Guid.NewGuid()))
            .Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        dmProblem.Status.Should().Be(StatusCodes.Status409Conflict);
        dmProblem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/device-mismatch");
        dmProblem.Extensions["errorCode"].Should().Be("DEVICE_MISMATCH");
        dmProblem.Detail.Should().NotContain("DEVICE_MISMATCH");
        dmProblem.Detail.Should().StartWith("Vé thi đã được khóa cố định");

        sender.Setup(s => s.Send(It.IsAny<SubmitExamSetForReviewCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Failure(OfficialExamErrors.SectionNotFound));
        var secNotFoundOfficial = (await officialController.SubmitExamSetReview(Guid.NewGuid()))
            .Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        secNotFoundOfficial.Status.Should().Be(StatusCodes.Status404NotFound);
        secNotFoundOfficial.Extensions["errorCode"].Should().Be("SECTION_NOT_FOUND");
        secNotFoundOfficial.Detail.Should().NotContain("SECTION_NOT_FOUND");

        sender.Setup(s => s.Send(It.IsAny<SubmitExamSetForReviewCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Failure(OfficialExamErrors.ExamSetNotAssigned));
        var examSetConflictOfficial = (await officialController.SubmitExamSetReview(Guid.NewGuid()))
            .Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        examSetConflictOfficial.Status.Should().Be(StatusCodes.Status409Conflict);
        examSetConflictOfficial.Extensions["errorCode"].Should().Be("EXAM_SET_NOT_ASSIGNED");
        examSetConflictOfficial.Detail.Should().Be(OfficialExamErrors.ExamSetNotAssigned);

        // 2. OfficialExamKioskController: SubmissionAlreadyExists -> 409 + errorCode, SectionNotFound -> 404 + errorCode
        var kioskController = new OfficialExamKioskController(sender.Object)
        {
            ControllerContext = BuildContext(actorId, UserRole.Student)
        };
        sender.Setup(s => s.Send(It.IsAny<SaveWritingDraftCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.SubmissionAlreadyExists));
        var subAlreadyKiosk = (await kioskController.SaveWritingDraft(ticketId, questionId, new SaveWritingDraftRequest { DraftVersion = 1, WrittenAnswerText = "x" }))
            .Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        subAlreadyKiosk.Status.Should().Be(StatusCodes.Status409Conflict);
        subAlreadyKiosk.Extensions["errorCode"].Should().Be("SUBMISSION_ALREADY_EXISTS");
        subAlreadyKiosk.Detail.Should().Be(OfficialExamErrors.SubmissionAlreadyExists);

        sender.Setup(s => s.Send(It.IsAny<CompleteTicketSectionCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<CompleteTicketSectionResponse>.Failure(OfficialExamErrors.SectionNotFound));
        var secNotFoundKiosk = (await kioskController.CompleteSection(ticketId, sectionId))
            .Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        secNotFoundKiosk.Status.Should().Be(StatusCodes.Status404NotFound);
        secNotFoundKiosk.Extensions["errorCode"].Should().Be("SECTION_NOT_FOUND");
        secNotFoundKiosk.Detail.Should().NotContain("SECTION_NOT_FOUND");

        // 3. OfficialExamSubmissionsController: ShiftNotOpen/ExamSetNotAssigned -> 409 + errorCode, StudentNotFound/SectionNotFound -> 404
        var subController = new OfficialExamSubmissionsController(sender.Object)
        {
            ControllerContext = BuildContext(actorId, UserRole.Student)
        };
        sender.Setup(s => s.Send(It.IsAny<SubmitOfficialQuestionAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.ShiftNotOpen));
        var shiftNotOpenSub = (await subController.SubmitQuestionAnswer(ticketId, questionId, new SubmitOfficialQuestionAnswerRequest { WrittenAnswerText = "x" }))
            .Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        shiftNotOpenSub.Status.Should().Be(StatusCodes.Status409Conflict);
        shiftNotOpenSub.Extensions["errorCode"].Should().Be("SHIFT_NOT_OPEN");
        shiftNotOpenSub.Detail.Should().Be(OfficialExamErrors.ShiftNotOpen);

        sender.Setup(s => s.Send(It.IsAny<SubmitOfficialQuestionAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.ExamSetNotAssigned));
        var noSetSub = (await subController.SubmitQuestionAnswer(ticketId, questionId, new SubmitOfficialQuestionAnswerRequest { WrittenAnswerText = "x" }))
            .Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        noSetSub.Status.Should().Be(StatusCodes.Status409Conflict);
        noSetSub.Extensions["errorCode"].Should().Be("EXAM_SET_NOT_ASSIGNED");
        noSetSub.Detail.Should().Be(OfficialExamErrors.ExamSetNotAssigned);

        sender.Setup(s => s.Send(It.IsAny<SubmitOfficialQuestionAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.StudentNotFound));
        var studentNotFoundSub = (await subController.SubmitQuestionAnswer(ticketId, questionId, new SubmitOfficialQuestionAnswerRequest { WrittenAnswerText = "x" }))
            .Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        studentNotFoundSub.Status.Should().Be(StatusCodes.Status404NotFound);

        sender.Setup(s => s.Send(It.IsAny<SubmitOfficialQuestionAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SectionNotFound));
        var secNotFoundSub = (await subController.SubmitQuestionAnswer(ticketId, questionId, new SubmitOfficialQuestionAnswerRequest { WrittenAnswerText = "x" }))
            .Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        secNotFoundSub.Status.Should().Be(StatusCodes.Status404NotFound);
        secNotFoundSub.Extensions["errorCode"].Should().Be("SECTION_NOT_FOUND");
        secNotFoundSub.Detail.Should().NotContain("SECTION_NOT_FOUND");

        // 4. BUG-01 parity: OfficialExamErrors.AudioObjectInvalid -> 409 Conflict + errorCode AUDIO_OBJECT_INVALID cho Desktop Kiosk
        sender.Setup(s => s.Send(It.IsAny<SealOfficialExamAudioCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<OfficialExamAudioSealResponse>.Failure(OfficialExamErrors.AudioObjectInvalid));
        var invalidAudioSeal = (await subController.SealAudio(ticketId, new SealOfficialExamAudioRequest("official-exams/invalid.webm", new string('a', 64))))
            .Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        invalidAudioSeal.Status.Should().Be(StatusCodes.Status409Conflict);
        invalidAudioSeal.Extensions["errorCode"].Should().Be("AUDIO_OBJECT_INVALID");
        invalidAudioSeal.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/audio-object-invalid");
        invalidAudioSeal.Detail.Should().Be(OfficialExamErrors.AudioObjectInvalid);

        sender.Setup(s => s.Send(It.IsAny<SubmitOfficialQuestionAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.AudioObjectInvalid));
        var invalidAudioAnswer = (await subController.SubmitQuestionAnswer(ticketId, questionId, new SubmitOfficialQuestionAnswerRequest { AudioObjectKey = "official-exams/invalid.webm", AudioHashSha256 = new string('a', 64) }))
            .Should().BeOfType<ObjectResult>().Which.Value.Should().BeOfType<ProblemDetails>().Subject;
        invalidAudioAnswer.Status.Should().Be(StatusCodes.Status409Conflict);
        invalidAudioAnswer.Extensions["errorCode"].Should().Be("AUDIO_OBJECT_INVALID");
        invalidAudioAnswer.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/audio-object-invalid");
        invalidAudioAnswer.Detail.Should().Be(OfficialExamErrors.AudioObjectInvalid);
    }

    private sealed class InterceptingTicketDecisionDbContext(
        DbContextOptions<OralExamDbContext> options,
        Func<Guid, CancellationToken, Task>? beforeTicketDecision = null,
        Func<Guid, CancellationToken, Task>? afterTicketDecision = null)
        : OralExamDbContext(options), IApplicationDbContext
    {
        async Task<T> IApplicationDbContext.ExecuteTicketDecisionAsync<T>(
            Guid ticketId,
            Func<CancellationToken, Task<T>> decision,
            CancellationToken cancellationToken)
        {
            if (beforeTicketDecision is not null)
            {
                await beforeTicketDecision(ticketId, cancellationToken);
            }

            var result = await base.ExecuteTicketDecisionAsync(ticketId, decision, cancellationToken);

            if (afterTicketDecision is not null)
            {
                await afterTicketDecision(ticketId, cancellationToken);
            }

            return result;
        }
    }

    [Fact(DisplayName = "V4K-21: UpdateExamShiftStatus guards, không start clock vé Lobby, và REPLACE candidates diff in-place")]
    public async Task ShiftOpenGuards_BatchLobbyInit_AndReplaceCandidatesDiffInPlace()
    {
        // A. Chặn mở ca khi EndTime <= UtcNow
        var fxPast = await SeedV4FixtureAsync(shiftPublished: false);
        await using var _1 = fxPast.Db;
        fxPast.Shift.Status = ExamShiftWindow.Scheduled;
        fxPast.Shift.StartTime = DateTime.UtcNow.AddHours(-2);
        fxPast.Shift.EndTime = DateTime.UtcNow.AddMinutes(-5);
        await fxPast.Db.SaveChangesAsync();

        var pastOpen = await new UpdateExamShiftStatusCommandHandler(fxPast.Db)
            .Handle(new UpdateExamShiftStatusCommand(fxPast.Officer.Id, UserRole.ExaminationOfficer, fxPast.Shift.Id, ExamShiftWindow.InProgress), default);
        pastOpen.IsSuccess.Should().BeFalse();
        pastOpen.Error.Should().StartWith("CONFLICT:");

        // B. Chặn mở ca khi IsExamPublished=true nhưng vẫn còn vé SessionSetId == null
        var fxUnassigned = await SeedV4FixtureAsync(shiftPublished: true);
        await using var _2 = fxUnassigned.Db;
        fxUnassigned.Shift.Status = ExamShiftWindow.Scheduled;
        var extraStudent = new User { Id = Guid.NewGuid(), Email = "sv.unassigned.v4@fpt.edu.vn", FullName = "SV Unassigned", StudentCode = "SE189201", Role = UserRole.Student, IsActive = true };
        fxUnassigned.Db.Users.Add(extraStudent);
        fxUnassigned.Db.StudentExamTickets.Add(new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fxUnassigned.Shift.Id,
            StudentId = extraStudent.Id,
            SessionSetId = null,
            SeatNumber = 2,
            Status = ExamTicketStatus.Scheduled
        });
        await fxUnassigned.Db.SaveChangesAsync();

        var unassignedOpen = await new UpdateExamShiftStatusCommandHandler(fxUnassigned.Db)
            .Handle(new UpdateExamShiftStatusCommand(fxUnassigned.Officer.Id, UserRole.ExaminationOfficer, fxUnassigned.Shift.Id, ExamShiftWindow.InProgress), default);
        unassignedOpen.IsSuccess.Should().BeFalse();
        unassignedOpen.Error.Should().StartWith("CONFLICT:");

        // C. Mở ca cho 2 vé Lobby không được tự khởi chạy clock trước Student /start.
        var fxBatch = await SeedV4FixtureAsync(shiftPublished: false, ticketStarted: false);
        await using var _3 = fxBatch.Db;
        fxBatch.Shift.Status = ExamShiftWindow.Scheduled;
        (await fxBatch.Db.OfficialExamSessions.SingleAsync(s => s.Id == fxBatch.Shift.SessionId)).ExamDistributionMode = ExamDistributionModes.SharedPerShift;
        var student2 = new User { Id = Guid.NewGuid(), Email = "sv.lobby2.v4@fpt.edu.vn", FullName = "SV Lobby 2", StudentCode = "SE189202", Role = UserRole.Student, IsActive = true };
        var ticket2 = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fxBatch.Shift.Id,
            StudentId = student2.Id,
            SessionSetId = fxBatch.SessionSet.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Scheduled
        };
        fxBatch.Db.Users.Add(student2);
        fxBatch.Db.StudentExamTickets.Add(ticket2);
        await fxBatch.Db.SaveChangesAsync();

        var checkInHandler = new CheckInExamTicketCommandHandler(fxBatch.Db, new CheckInExamTicketCommandValidator());
        (await checkInHandler.Handle(new CheckInExamTicketCommand(fxBatch.Student.Id, fxBatch.Ticket.Id, "127.0.0.1", fxBatch.StartUtc, "BYOD-V4-BATCH-001", "4.1.0"), default)).IsSuccess.Should().BeTrue();
        (await checkInHandler.Handle(new CheckInExamTicketCommand(student2.Id, ticket2.Id, "127.0.0.1", fxBatch.StartUtc, "BYOD-V4-BATCH-002", "4.1.0"), default)).IsSuccess.Should().BeTrue();

        var batchOpen = await new UpdateExamShiftStatusCommandHandler(fxBatch.Db)
            .Handle(new UpdateExamShiftStatusCommand(fxBatch.Officer.Id, UserRole.ExaminationOfficer, fxBatch.Shift.Id, ExamShiftWindow.InProgress), default);
        batchOpen.IsSuccess.Should().BeTrue(batchOpen.Error);

        foreach (var tid in new[] { fxBatch.Ticket.Id, ticket2.Id })
        {
            var secs = await fxBatch.Db.TicketSectionStates.AsNoTracking().Where(s => s.TicketId == tid).ToListAsync();
            var slots = await fxBatch.Db.TicketSlotStates.AsNoTracking().Where(s => s.TicketId == tid).ToListAsync();
            secs.Should().BeEmpty("mở ca không được tự khởi chạy đồng hồ trước Student /start");
            slots.Should().BeEmpty("mở ca không được tự khởi chạy đồng hồ trước Student /start");
            var tk = await fxBatch.Db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == tid);
            tk.ExamStartedAt.Should().BeNull();
            tk.ExamDeadlineUtc.Should().BeNull();
        }

        // D. CommitSessionCandidateImport chế độ REPLACE diff tại chỗ (giữ nguyên Id bản ghi trùng, xóa bỏ phần thừa, thêm mới phần thiếu)
        await using var candDb = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.replace@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var sv1 = new User { Id = Guid.NewGuid(), Email = "sv1.rep@fpt.edu.vn", FullName = "SV 1", StudentCode = "SE187001", Role = UserRole.Student, IsActive = true };
        var sv2 = new User { Id = Guid.NewGuid(), Email = "sv2.rep@fpt.edu.vn", FullName = "SV 2", StudentCode = "SE187002", Role = UserRole.Student, IsActive = true };
        var sv3 = new User { Id = Guid.NewGuid(), Email = "sv3.rep@fpt.edu.vn", FullName = "SV 3", StudentCode = "SE187003", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(1)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", SemesterId = sem.Id, IsActive = true };
        var reSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamAttemptType = OfficialExamAttemptType.RetakeExam,
            Title = "RE Replace Diff",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(10)),
            Status = "scheduled",
            CreatedBy = officer.Id
        };
        var keptCandidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = reSession.Id, StudentId = sv1.Id, ImportedBy = officer.Id, ImportedAt = DateTime.UtcNow.AddHours(-1) };
        var removedCandidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = reSession.Id, StudentId = sv2.Id, ImportedBy = officer.Id, ImportedAt = DateTime.UtcNow.AddHours(-1) };
        candDb.AddRange(officer, sv1, sv2, sv3, sem, course, reSession, keptCandidate, removedCandidate);
        await candDb.SaveChangesAsync();

        var replaceRes = await new CommitSessionCandidateImportCommandHandler(candDb).Handle(
            new CommitSessionCandidateImportCommand(
                officer.Id,
                reSession.Id,
                "REPLACE",
                [new CandidateRosterImportRow(2, sv1.StudentCode!), new CandidateRosterImportRow(3, sv3.StudentCode!)]),
            default);
        replaceRes.IsSuccess.Should().BeTrue(replaceRes.Error);
        replaceRes.Value.ImportedCount.Should().Be(2);
        replaceRes.Value.TotalCandidateCount.Should().Be(2);

        var finalCandidates = await candDb.OfficialExamCandidates.AsNoTracking().Where(c => c.SessionId == reSession.Id).ToListAsync();
        finalCandidates.Should().HaveCount(2);
        finalCandidates.Single(c => c.StudentId == sv1.Id).Id.Should().Be(keptCandidate.Id, "bản ghi trùng phải được giữ nguyên Id thay vì xóa rồi chèn lại");
        finalCandidates.Should().NotContain(c => c.StudentId == sv2.Id);
        finalCandidates.Should().Contain(c => c.StudentId == sv3.Id);
    }

    [Fact(DisplayName = "V4K-22: Khi ca thi vẫn ở trạng thái scheduled (dù IsExamPublished=true), chặn ValidateActiveSubmissionWindow, CreateQuestionAudioUploadAuthorization và ẩn dữ liệu đề trên GetOfficialExamTicketState")]
    public async Task ScheduledShift_BlocksActiveSubmissionAndAudioUpload_AndHidesFollowUpsInTicketState()
    {
        var fx = await SeedV4FixtureAsync(shiftPublished: true, ticketStarted: false);
        await using var _ = fx.Db;

        var deviceId = "BYOD-V4-SCHED-GUARD-022";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        checkIn.IsSuccess.Should().BeTrue(checkIn.Error);
        var token = checkIn.Value.ActiveSessionToken!;

        fx.Db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = fx.Ticket.Id,
            ExamQuestionId = fx.Q1StimulusMulti.Id,
            QuestionItemId = fx.Q1Item1.Id,
            IsFollowUp = true,
            FollowUpIndex = 1,
            GeneratedFollowUpPrompt = "Prompt không được lộ khi ca còn scheduled?",
            GradingStatus = "pending",
            SubmittedAt = fx.StartUtc
        });
        fx.Shift.Status = ExamShiftWindow.Scheduled;
        await fx.Db.SaveChangesAsync();

        // 1. ValidateActiveSubmissionWindow chặn ca scheduled
        var windowErr = ExamShiftWindow.ValidateActiveSubmissionWindow(fx.Shift, fx.StartUtc);
        windowErr.Should().NotBeNull();
        windowErr.Should().StartWith("CONFLICT:");

        // 2. CreateQuestionAudioUploadAuthorization chặn ca scheduled -> ShiftNotOpen
        var storage = new StubStorageService();
        var authRes = await new CreateQuestionAudioUploadAuthorizationCommandHandler(fx.Db, storage)
            .Handle(new CreateQuestionAudioUploadAuthorizationCommand(fx.Student.Id, fx.Ticket.Id, fx.Q1StimulusMulti.Id, 0, null, deviceId, token, fx.StartUtc, fx.Q1Item1.Id), default);
        authRes.IsSuccess.Should().BeFalse();
        authRes.Error.Should().Be(OfficialExamErrors.TicketNotInProgress);

        // 3. GetOfficialExamTicketState không lộ FollowUps và SubmittedQuestionItemIds khi ca còn scheduled
        var stateRes = await new GetOfficialExamTicketStateQueryHandler(fx.Db)
            .Handle(new GetOfficialExamTicketStateQuery(fx.Student.Id, fx.Ticket.Id, deviceId, token), default);
        stateRes.IsSuccess.Should().BeTrue(stateRes.Error);
        stateRes.Value.FollowUps.Should().BeEmpty();
        stateRes.Value.SubmittedQuestionItemIds.Should().BeEmpty();
    }

    [Fact(DisplayName = "V4K-23: GenerateOfficialExamFollowUp luôn trả QuestionItemId và tái kiểm tra đồng hồ 2 tầng trong nhánh poll JobInFlight")]
    public async Task GenerateFollowUp_ReturnsQuestionItemId_AndRevalidatesClockInJobInFlightPollBranch()
    {
        var dbName = $"mf04-v4-fu-poll-{Guid.NewGuid():N}";
        var dbOptions = new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(dbName).Options;

        var fxSeed = await SeedV4FixtureAsync(sec1StrictTimers: true, sec1DurationMinutes: 5, slot1ADurationSeconds: 120, slot1BDurationSeconds: 120);
        await using var _seed = fxSeed.Db;

        // 1. Kiểm tra QuestionItemId trên nhánh sinh mới & idempotent replay của V4 fixture
        var deviceA = "BYOD-V4-FU-ITEMID-023A";
        var checkIn = await new CheckInExamTicketCommandHandler(fxSeed.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fxSeed.Student.Id, fxSeed.Ticket.Id, "127.0.0.1", fxSeed.StartUtc, deviceA, "4.1.0"), default);
        var tokenA = checkIn.Value.ActiveSessionToken!;

        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = fxSeed.Ticket.Id,
            ExamQuestionId = fxSeed.Q1StimulusMulti.Id,
            QuestionItemId = fxSeed.Q1Item2.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            TranscriptWhisper = "Phân tích kỹ thuật sử dụng message broker kết hợp idempotency key để xử lý tải cao ổn định.",
            GradingStatus = "pending",
            SubmittedAt = DateTime.UtcNow
        };
        fxSeed.Db.ExamQuestionSubmissions.Add(sub);
        await fxSeed.Db.SaveChangesAsync();

        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AiGradingResult
            {
                Score = 7.0m,
                ConfidenceScore = 0.9m,
                FollowUpPrompt = "Bạn xử lý trùng thông điệp khi consumer khởi động lại bằng chiến lược lưu khóa idempotency như thế nào?"
            });

        var handler = new GenerateOfficialExamFollowUpCommandHandler(fxSeed.Db, aiMock.Object);
        var generated = await handler.Handle(new GenerateOfficialExamFollowUpCommand(fxSeed.Student.Id, fxSeed.Ticket.Id, sub.Id, deviceA, tokenA), default);
        generated.IsSuccess.Should().BeTrue(generated.Error);
        generated.Value.HasMoreFollowUp.Should().BeTrue();
        generated.Value.QuestionItemId.Should().Be(fxSeed.Q1Item2.Id);

        var replay = await handler.Handle(new GenerateOfficialExamFollowUpCommand(fxSeed.Student.Id, fxSeed.Ticket.Id, sub.Id, deviceA, tokenA), default);
        replay.IsSuccess.Should().BeTrue(replay.Error);
        replay.Value.HasMoreFollowUp.Should().BeTrue();
        replay.Value.QuestionItemId.Should().Be(fxSeed.Q1Item2.Id);

        // 2. Nhánh poll JobInFlight: worker ghi GeneratedFollowUpPrompt sau preClaim nhưng Slot 1A đã còn < 15s -> PHẢI cắt HasMoreFollowUp = false
        var startUtc = DateTime.UtcNow;
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var semId = Guid.NewGuid();
        var structId = Guid.NewGuid();
        var secId = Guid.NewGuid();
        var slotId = Guid.NewGuid();
        var qId = Guid.NewGuid();
        var itemId = Guid.NewGuid();
        var setId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var ssId = Guid.NewGuid();
        var shiftId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();
        var subPollId = Guid.NewGuid();
        var deviceB = "BYOD-V4-FU-POLL-023B";
        var tokenB = "kiosk-poll-token-023b";

        await using (var setupDb = new OralExamDbContext(dbOptions))
        {
            var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = courseId, Code = "MULTI", Name = "Multi", ArchetypeCode = QuestionArchetype.StimulusMultiOral, IsActive = true };
            var sec = new ExamStructureSection { Id = secId, StructureId = structId, OrderIndex = 1, Title = "P1", DurationMinutes = 5, HasStrictSlotTimers = true };
            var slot = new ExamStructureSlot { Id = slotId, StructureId = structId, SectionId = secId, GlobalOrderIndex = 1, SlotOrderInSection = 1, QuestionTypeId = qt.Id, MaxPoints = 10m, HasFollowUp = true, MaxFollowUpQuestions = 1, DurationSeconds = 120, MinSubItems = 1, MaxSubItems = 1, GradingMode = SlotGradingMode.TranscriptRubric };
            var sectionState = new TicketSectionState { Id = Guid.NewGuid(), TicketId = ticketId, SectionId = secId, SectionOrderIndex = 1, Status = TicketSectionStatus.InProgress, AllocatedSeconds = 300, StartedAt = startUtc, DeadlineUtc = startUtc.AddMinutes(5) };
            var slotState = new TicketSlotState { Id = Guid.NewGuid(), TicketId = ticketId, SectionStateId = sectionState.Id, SlotId = slotId, SlotOrderInSection = 1, Status = TicketSlotStatus.InProgress, AllocatedSeconds = 120, StartedAt = startUtc, DeadlineUtc = startUtc.AddSeconds(90) };
            setupDb.AddRange(
                new User { Id = studentId, Email = "sv.poll@fpt.edu.vn", FullName = "SV Poll", StudentCode = "SE189230", Role = UserRole.Student, IsActive = true },
                new Semester { Id = semId, Code = "FA26", Name = "Fall 2026", IsActive = true },
                new Course { Id = courseId, Code = "SWD392", Name = "SWD392", SemesterId = semId, IsActive = true },
                qt,
                new ExamStructure { Id = structId, CourseId = courseId, Name = "S", StructureKind = ExamStructureKind.Official, DurationMinutes = 5, TotalQuestions = 1, IsActive = true },
                sec,
                slot,
                new ExamSet { Id = setId, CourseId = courseId, StructureId = structId, SetCode = "POLL-01", Status = ExamSetStatus.Official, IsActive = true },
                new ExamQuestion { Id = qId, CourseId = courseId, QuestionTypeId = qt.Id, RubricId = Guid.NewGuid(), Title = "Q", Content = "Content", ApprovalStatus = "APPROVED", IsActive = true },
                new ExamQuestionItem { Id = itemId, ExamQuestionId = qId, OrderIndex = 1, PromptText = "Sub 1", InternalWeight = 1m },
                new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = setId, ExamQuestionId = qId, StructureSlotId = slotId, OrderIndex = 1 },
                new OfficialExamSession { Id = sessionId, CourseId = courseId, SemesterId = semId, ExamStructureId = structId, Title = "Poll", ExamDate = DateOnly.FromDateTime(startUtc), Status = "in_progress" },
                new OfficialExamSessionSet { Id = ssId, SessionId = sessionId, SemesterId = semId, CourseId = courseId, ExamSetId = setId, StructureId = structId, SourceType = SessionSetSourceType.FromBank, HandedOverAt = startUtc },
                new RealExamSessionShift { Id = shiftId, SessionId = sessionId, ShiftName = "Ca Poll", RoomLab = "L1", StartTime = startUtc.AddMinutes(-5), EndTime = startUtc.AddMinutes(30), Status = ExamShiftWindow.InProgress, IsExamPublished = true },
                new StudentExamTicket
                {
                    Id = ticketId,
                    ShiftId = shiftId,
                    StudentId = studentId,
                    SessionSetId = ssId,
                    SeatNumber = 1,
                    Status = ExamTicketStatus.InProgress,
                    DeviceId = deviceB,
                    DeviceLockedAt = startUtc,
                    DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(tokenB),
                    ExamStartedAt = startUtc,
                    ExamDeadlineUtc = startUtc.AddMinutes(5)
                },
                sectionState,
                slotState,
                new ExamQuestionSubmission
                {
                    Id = subPollId,
                    TicketId = ticketId,
                    ExamQuestionId = qId,
                    QuestionItemId = itemId,
                    IsFollowUp = false,
                    FollowUpIndex = 0,
                    TranscriptWhisper = "Câu trả lời đầy đủ cho bài thi vấn đáp",
                    GradingStatus = "pending",
                    SubmittedAt = startUtc
                },
                new GradingJob
                {
                    Id = Guid.NewGuid(),
                    SubmissionId = subPollId,
                    Status = "processing",
                    LockedUntil = startUtc.AddMinutes(5),
                    CreatedAt = startUtc,
                    UpdatedAt = startUtc
                });
            await setupDb.SaveChangesAsync();
        }

        await using var hookedDb = new InterceptingTicketDecisionDbContext(
            dbOptions,
            afterTicketDecision: async (_, ct) =>
            {
                await using var writerDb = new OralExamDbContext(dbOptions);
                var trackedSub = await writerDb.ExamQuestionSubmissions.SingleAsync(s => s.Id == subPollId, ct);
                trackedSub.GeneratedFollowUpPrompt = "Prompt đến muộn khi Slot chỉ còn 5 giây?";
                var trackedSlot = await writerDb.TicketSlotStates.SingleAsync(s => s.TicketId == ticketId && s.SlotId == slotId, ct);
                trackedSlot.DeadlineUtc = DateTime.UtcNow.AddSeconds(5);
                await writerDb.SaveChangesAsync(ct);
            });

        var pollRes = await new GenerateOfficialExamFollowUpCommandHandler(hookedDb)
            .Handle(new GenerateOfficialExamFollowUpCommand(studentId, ticketId, subPollId, deviceB, tokenB), default);

        pollRes.IsSuccess.Should().BeTrue(pollRes.Error);
        pollRes.Value.HasMoreFollowUp.Should().BeFalse("đồng hồ Slot đã dưới 15s khi poll JobInFlight nên phải cắt follow-up");
        pollRes.Value.FollowUpPrompt.Should().BeNull();
        pollRes.Value.QuestionItemId.Should().Be(itemId);
    }

    [Fact(DisplayName = "V4K-24: SubmitOfficialExam chặn vé AUDITED/LOCKED trước nhánh 202, gán WrittenAnswerText='' cho slot viết trống, CompleteSlot/Section nhận diện TEXT_WRITING theo ArchetypeCode, và Heartbeat đọc mới khi vé bị khóa đồng thời")]
    public async Task SubmitGuards_EmptyTextWritingParity_ArchetypeDetection_AndHeartbeatFreshState()
    {
        // A & B. SubmitOfficialExam gán WrittenAnswerText == "" cho slot TEXT_WRITING bỏ trống và null cho slot Oral bỏ trống;
        // sau đó khi vé bị đình chỉ (AUDITED) hoặc LOCKED thì KHÔNG được trả idempotent 202!
        var fx = await SeedV4FixtureAsync(sec1StrictTimers: false, sec1AllowSlotCarryOver: false, sec2StrictTimers: false, sec2AllowSlotCarryOver: false);
        await using var _ = fx.Db;

        var deviceId = "BYOD-V4-SUB-GUARD-024";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", fx.StartUtc, deviceId, "4.1.0"), default);
        var token = checkIn.Value.ActiveSessionToken!;

        var submitHandler = new SubmitOfficialExamCommandHandler(fx.Db);
        var finalized = await submitHandler.Handle(
            new SubmitOfficialExamCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", null, deviceId, token, FinalizePerTurn: true),
            default);
        finalized.IsSuccess.Should().BeTrue(finalized.Error);

        var emptyWritingSub = await fx.Db.ExamQuestionSubmissions.AsNoTracking()
            .SingleAsync(s => s.TicketId == fx.Ticket.Id && s.ExamQuestionId == fx.Q2Writing.Id);
        emptyWritingSub.WrittenAnswerText.Should().Be(string.Empty, "slot TEXT_WRITING bỏ trống phải đánh dấu WrittenAnswerText = \"\" thay vì null");

        var emptyOralSub = await fx.Db.ExamQuestionSubmissions.AsNoTracking()
            .SingleAsync(s => s.TicketId == fx.Ticket.Id && s.ExamQuestionId == fx.Q3OralStandard.Id);
        emptyOralSub.WrittenAnswerText.Should().BeNull();

        // Vé chuyển sang AUDITED (như sau SuspendExamTicket/hậu kiểm) -> gọi lại SubmitOfficialExam phải bị từ chối thay vì 202
        var trackedTicket = await fx.Db.StudentExamTickets.SingleAsync(t => t.Id == fx.Ticket.Id);
        trackedTicket.Status = ExamTicketStatus.Audited;
        await fx.Db.SaveChangesAsync();

        var auditedRetry = await submitHandler.Handle(
            new SubmitOfficialExamCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", null, deviceId, token, FinalizePerTurn: true),
            default);
        auditedRetry.IsSuccess.Should().BeFalse();
        auditedRetry.Error.Should().Be(OfficialExamErrors.SubmissionAlreadyExists);

        trackedTicket.IsLocked = true;
        trackedTicket.Status = ExamTicketStatus.Locked;
        await fx.Db.SaveChangesAsync();

        var lockedRetry = await submitHandler.Handle(
            new SubmitOfficialExamCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", null, deviceId, token, FinalizePerTurn: true),
            default);
        lockedRetry.IsSuccess.Should().BeFalse();
        lockedRetry.Error.Should().Be(OfficialExamErrors.TicketLocked);

        // C. CompleteTicketSlot & CompleteTicketSection nhận diện TEXT_WRITING theo ArchetypeCode của câu hỏi ngay cả khi GradingMode == TRANSCRIPT_RUBRIC (dữ liệu chuyển đổi legacy)
        var fxArch = await SeedV4FixtureAsync(
            sec1StrictTimers: true,
            slot1ADurationSeconds: 30,
            slot1BDurationSeconds: 60,
            configureBeforeSave: (slot1B, _, _, _) =>
            {
                slot1B.QuestionTypeId = Guid.Empty;
                slot1B.GradingMode = SlotGradingMode.TranscriptRubric;
            });
        await using var _arch = fxArch.Db;

        var deviceArch = "BYOD-V4-ARCH-024C";
        var checkInArch = await new CheckInExamTicketCommandHandler(fxArch.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fxArch.Student.Id, fxArch.Ticket.Id, "127.0.0.1", fxArch.StartUtc, deviceArch, "4.1.0"), default);
        var tokenArch = checkInArch.Value.ActiveSessionToken!;
        var clockArch = new MutableTimeProvider(new DateTimeOffset(fxArch.StartUtc.AddSeconds(10), TimeSpan.Zero));

        (await new CompleteTicketSlotCommandHandler(fxArch.Db, clockArch)
            .Handle(new CompleteTicketSlotCommand(fxArch.Student.Id, fxArch.Ticket.Id, fxArch.Slot1A.Id, SlotCompletionReason.ManualNext, true, deviceArch, tokenArch), default))
            .IsSuccess.Should().BeTrue();

        // Lưu bản nháp viết cho Q2Writing (Slot1B có GradingMode = TRANSCRIPT_RUBRIC nhưng QuestionType.ArchetypeCode = TEXT_WRITING)
        fxArch.Db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = fxArch.Ticket.Id,
            ExamQuestionId = fxArch.Q2Writing.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            WrittenAnswerText = "Bản nháp bài viết hợp lệ theo ArchetypeCode",
            GradingStatus = "draft",
            DraftVersion = 1,
            SubmittedAt = fxArch.StartUtc.AddSeconds(12)
        });
        await fxArch.Db.SaveChangesAsync();

        var completeWritingSlot = await new CompleteTicketSlotCommandHandler(fxArch.Db, clockArch)
            .Handle(new CompleteTicketSlotCommand(fxArch.Student.Id, fxArch.Ticket.Id, fxArch.Slot1B.Id, SlotCompletionReason.ManualNext, false, deviceArch, tokenArch), default);
        completeWritingSlot.IsSuccess.Should().BeTrue(completeWritingSlot.Error);

        // D. KioskHeartbeat đọc lại trạng thái mới nhất từ tracked nếu vé vừa bị khóa đồng thời trước khi vào lock
        var hbDbName = $"mf04-v4-hb-race-{Guid.NewGuid():N}";
        var hbOptions = new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(hbDbName).Options;
        var hbStart = DateTime.UtcNow;
        var hbStudentId = Guid.NewGuid();
        var hbShiftId = Guid.NewGuid();
        var hbTicketId = Guid.NewGuid();
        var hbDevice = "BYOD-V4-HB-RACE-024D";
        var hbToken = "hb-race-token-024d";

        await using (var setupDb = new OralExamDbContext(hbOptions))
        {
            setupDb.AddRange(
                new User { Id = hbStudentId, Email = "sv.hbrace@fpt.edu.vn", FullName = "SV HB", StudentCode = "SE189240", Role = UserRole.Student, IsActive = true },
                new RealExamSessionShift { Id = hbShiftId, SessionId = Guid.NewGuid(), ShiftName = "Ca HB", RoomLab = "L1", StartTime = hbStart.AddMinutes(-10), EndTime = hbStart.AddMinutes(50), Status = ExamShiftWindow.InProgress, IsExamPublished = true },
                new StudentExamTicket
                {
                    Id = hbTicketId,
                    ShiftId = hbShiftId,
                    StudentId = hbStudentId,
                    SeatNumber = 1,
                    Status = ExamTicketStatus.InProgress,
                    DeviceId = hbDevice,
                    DeviceLockedAt = hbStart.AddMinutes(-5),
                    DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(hbToken),
                    ExamStartedAt = hbStart.AddMinutes(-5),
                    ExamDeadlineUtc = hbStart.AddMinutes(20)
                },
                new TicketSectionState
                {
                    Id = Guid.NewGuid(),
                    TicketId = hbTicketId,
                    SectionId = Guid.NewGuid(),
                    SectionOrderIndex = 1,
                    Status = TicketSectionStatus.InProgress,
                    AllocatedSeconds = 60,
                    StartedAt = hbStart.AddMinutes(-5),
                    DeadlineUtc = hbStart.AddSeconds(-30) // Đã quá 5s grace để kích hoạt nhánh ExecuteTicketDecisionAsync
                });
            await setupDb.SaveChangesAsync();
        }

        await using var hookedHbDb = new InterceptingTicketDecisionDbContext(
            hbOptions,
            beforeTicketDecision: async (tid, ct) =>
            {
                await using var concurrentDb = new OralExamDbContext(hbOptions);
                var t = await concurrentDb.StudentExamTickets.SingleAsync(x => x.Id == tid, ct);
                t.Status = ExamTicketStatus.Locked;
                t.IsLocked = true;
                await concurrentDb.SaveChangesAsync(ct);
            });

        var hbRes = await new KioskHeartbeatCommandHandler(hookedHbDb, new MutableTimeProvider(new DateTimeOffset(hbStart, TimeSpan.Zero)))
            .Handle(new KioskHeartbeatCommand(hbStudentId, hbTicketId, hbDevice, hbToken, "4.1.0", "127.0.0.1", 65, true, 1), default);

        hbRes.IsSuccess.Should().BeTrue(hbRes.Error);
        hbRes.Value.TicketStatus.Should().Be(ExamTicketStatus.Locked);
        hbRes.Value.IsLocked.Should().BeTrue();
        hbRes.Value.ShouldTerminateExam.Should().BeTrue();
    }

    [Fact(DisplayName = "V4K-25: OfficialExamProblemHelper map đủ 7 hằng lỗi legacy, GetActorId chặn Guid.Empty (401), và Create/BatchCreate Session trả ExamInputMode/TranscriptBufferSeconds từ Course")]
    public async Task ProblemHelperLegacyCodes_EmptySubUnauthorized_AndSessionInheritsCourseInputMode()
    {
        // 1. OfficialExamProblemHelper map đủ 7 hằng lỗi legacy mà giữ nguyên Detail tiếng Việt
        var legacyCases = new (string RawError, string ExpectedCode)[]
        {
            (OfficialExamErrors.AudioNotSealed, "AUDIO_NOT_SEALED"),
            (OfficialExamErrors.AudioHashMismatch, "AUDIO_HASH_MISMATCH"),
            (OfficialExamErrors.AudioObjectKeyMismatch, "AUDIO_OBJECT_KEY_MISMATCH"),
            (OfficialExamErrors.AudioObjectNotFound, "AUDIO_OBJECT_NOT_FOUND"),
            (OfficialExamErrors.SubmissionQuestionsMismatch, "SUBMISSION_QUESTIONS_MISMATCH"),
            (OfficialExamErrors.TicketNotScheduled, "TICKET_NOT_SCHEDULED"),
            (OfficialExamErrors.NoAvailableExamSet, "NO_AVAILABLE_EXAM_SET")
        };

        foreach (var (rawError, expectedCode) in legacyCases)
        {
            var (errorCode, _, cleanDetail) = OfficialExamProblemHelper.ParseMachineCodeAndMetadata(rawError);
            errorCode.Should().Be(expectedCode);
            cleanDetail.Should().Be(rawError);
        }

        // 2. GetActorId chặn Guid.Empty -> 401 Unauthorized trên OfficialExamsController & OfficialExamSubmissionsController
        var sender = new Mock<ISender>(MockBehavior.Strict);
        static ControllerContext EmptySubContext(string role) => new()
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(
                [
                    new Claim("sub", Guid.Empty.ToString()),
                    new Claim(ClaimTypes.Role, role)
                ], "test"))
            }
        };

        var officialCtrl = new OfficialExamsController(sender.Object) { ControllerContext = EmptySubContext(UserRole.Student) };
        (await officialCtrl.GetMyWorkstationTicket(default)).Should().BeOfType<UnauthorizedResult>();

        var submissionsCtrl = new OfficialExamSubmissionsController(sender.Object) { ControllerContext = EmptySubContext(UserRole.Student) };
        (await submissionsCtrl.Submit(Guid.NewGuid(), new SubmitOfficialExamRequest([]), default)).Should().BeOfType<UnauthorizedResult>();

        // 3. CreateOfficialExamSession & BatchCreateOfficialExamSessions trả ExamInputMode & TranscriptBufferSeconds từ Course
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.coursecfg@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(1)), IsActive = true };
        var course1 = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWD392",
            Name = "SWD392",
            SemesterId = sem.Id,
            ExamInputMode = ExamInputMode.VoiceOnly,
            TranscriptBufferSeconds = 35,
            IsActive = true
        };
        var course2 = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PRN231",
            Name = "PRN231",
            SemesterId = sem.Id,
            ExamInputMode = ExamInputMode.VoiceWithTranscriptEdit,
            TranscriptBufferSeconds = 75,
            IsActive = true
        };
        db.AddRange(officer, sem, course1, course2);
        await db.SaveChangesAsync();

        var singleRes = await new CreateOfficialExamSessionCommandHandler(db, new CreateOfficialExamSessionCommandValidator())
            .Handle(new CreateOfficialExamSessionCommand(
                officer.Id,
                course1.Id,
                null,
                "FE SWD392",
                new DateOnly(2026, 12, 10),
                false,
                OfficialExamRules.DefaultFollowUpQuestions,
                ExamInputMode.VoiceWithTranscriptEdit,
                120,
                OfficialExamAttemptType.FinalExam,
                sem.Id), default);
        singleRes.IsSuccess.Should().BeTrue(singleRes.Error);
        singleRes.Value.ExamInputMode.Should().Be(ExamInputMode.VoiceOnly);
        singleRes.Value.TranscriptBufferSeconds.Should().Be(35);

        var batchRes = await new BatchCreateOfficialExamSessionsCommandHandler(db)
            .Handle(new BatchCreateOfficialExamSessionsCommand(
                officer.Id,
                sem.Id,
                new DateOnly(2026, 12, 12),
                ExamInputMode.VoiceOnly,
                15,
                false,
                [new BatchCreateOfficialExamSessionCourseItemDto { CourseId = course2.Id }],
                OfficialExamAttemptType.FinalExam), default);
        batchRes.IsSuccess.Should().BeTrue(batchRes.Error);
        var batchSession = batchRes.Value.Sessions.Single();
        batchSession.ExamInputMode.Should().Be(ExamInputMode.VoiceWithTranscriptEdit);
        batchSession.TranscriptBufferSeconds.Should().Be(75);
    }

    [Fact(DisplayName = "V4K-26: ConsumeSlotAudioPlay mở nghe ngay không chặn PrepSeconds (cả timed và untimed slot lazy-create), giữ MaxAudioPlays và canonical AuditLog")]
    public async Task ConsumeSlotAudioPlay_EnforcesPrepSeconds_OnTimedAndUntimedSlots_AndLogsCanonicalAudit()
    {
        // 1. Timed slot (MaxAudioPlays = 2): gọi ngay tại +5s -> 200 OK (không còn chặn 409 SLOT_PREPARING) + KIOSK_SLOT_AUDIO_PLAY_CONSUMED
        var fxTimed = await SeedV4FixtureAsync(sec1StrictTimers: true, slot1ADurationSeconds: 60, slot1AMaxAudioPlays: 2);
        await using var _1 = fxTimed.Db;
        const string deviceTimed = "BYOD-V4-PREP-TIMED-026";
        var checkInTimed = await new CheckInExamTicketCommandHandler(fxTimed.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fxTimed.Student.Id, fxTimed.Ticket.Id, "127.0.0.1", fxTimed.StartUtc, deviceTimed, "4.1.0"), default);
        checkInTimed.IsSuccess.Should().BeTrue(checkInTimed.Error);
        var tokenTimed = checkInTimed.Value.ActiveSessionToken!;

        var prepClock = new MutableTimeProvider(new DateTimeOffset(fxTimed.StartUtc.AddSeconds(5), TimeSpan.Zero));
        var timedHandler = new ConsumeSlotAudioPlayCommandHandler(fxTimed.Db, prepClock);
        var firstPlay = await timedHandler.Handle(
            new ConsumeSlotAudioPlayCommand(fxTimed.Student.Id, fxTimed.Ticket.Id, fxTimed.Slot1A.Id, Guid.NewGuid(), deviceTimed, tokenTimed),
            default);
        firstPlay.IsSuccess.Should().BeTrue(firstPlay.Error);
        firstPlay.Value.AudioPlayCount.Should().Be(1);

        var secondPlay = await timedHandler.Handle(
            new ConsumeSlotAudioPlayCommand(fxTimed.Student.Id, fxTimed.Ticket.Id, fxTimed.Slot1A.Id, Guid.NewGuid(), deviceTimed, tokenTimed),
            default);
        secondPlay.IsSuccess.Should().BeTrue(secondPlay.Error);
        secondPlay.Value.AudioPlayCount.Should().Be(2);

        var thirdPlay = await timedHandler.Handle(
            new ConsumeSlotAudioPlayCommand(fxTimed.Student.Id, fxTimed.Ticket.Id, fxTimed.Slot1A.Id, Guid.NewGuid(), deviceTimed, tokenTimed),
            default);
        thirdPlay.IsSuccess.Should().BeFalse();
        thirdPlay.Error.Should().Be(OfficialExamErrors.AudioPlayLimitExceeded);

        var audits = await fxTimed.Db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == "KIOSK_SLOT_AUDIO_PLAY_CONSUMED")
            .ToListAsync();
        audits.Should().HaveCount(2);
        audits.Should().OnlyContain(a => a.EntityName == "ticket_slot_states");

        // 2. Untimed slot lazy-create (HasStrictSlotTimers = false):
        //    gọi ngay tại +10s thành công (không chặn SLOT_PREPARING) và vẫn neo StartedAt = sectionState.StartedAt.
        var fxUntimed = await SeedV4FixtureAsync(sec1StrictTimers: false, slot1AMaxAudioPlays: 2);
        await using var _2 = fxUntimed.Db;
        const string deviceUntimed = "BYOD-V4-PREP-UNTIMED-026";
        var checkInUntimed = await new CheckInExamTicketCommandHandler(fxUntimed.Db, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(fxUntimed.Student.Id, fxUntimed.Ticket.Id, "127.0.0.1", fxUntimed.StartUtc, deviceUntimed, "4.1.0"), default);
        checkInUntimed.IsSuccess.Should().BeTrue(checkInUntimed.Error);
        var tokenUntimed = checkInUntimed.Value.ActiveSessionToken!;

        var untimedClock = new MutableTimeProvider(new DateTimeOffset(fxUntimed.StartUtc.AddSeconds(10), TimeSpan.Zero));
        var untimedHandler = new ConsumeSlotAudioPlayCommandHandler(fxUntimed.Db, untimedClock);
        var untimedFirst = await untimedHandler.Handle(
            new ConsumeSlotAudioPlayCommand(fxUntimed.Student.Id, fxUntimed.Ticket.Id, fxUntimed.Slot1A.Id, Guid.NewGuid(), deviceUntimed, tokenUntimed),
            default);
        untimedFirst.IsSuccess.Should().BeTrue(untimedFirst.Error);
        untimedFirst.Value.AudioPlayCount.Should().Be(1);

        var lazySlotState = await fxUntimed.Db.TicketSlotStates.AsNoTracking()
            .SingleAsync(s => s.TicketId == fxUntimed.Ticket.Id && s.SlotId == fxUntimed.Slot1A.Id);
        lazySlotState.StartedAt.Should().Be(fxUntimed.StartUtc);
    }
}
