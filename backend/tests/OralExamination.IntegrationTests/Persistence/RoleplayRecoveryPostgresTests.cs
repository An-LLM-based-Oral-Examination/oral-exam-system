using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using OralExamination.API.Workers;
using OralExamination.Infrastructure.Channels;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.RoleplayAudio;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class RoleplayRecoveryPostgresTests(PostgresFixture fixture)
{
    [Fact]
    public async Task UpgradeFromDevelop_PreservesLegacyRecordingsAndInitializesPlayback()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var db = database.CreateContext();
        var data = await TestData.OfficialAsync(db);
        var turns = BuildDialogue(data, 6, null);
        turns[^1].FollowUpCompensatedSeconds = 27;
        db.AddRange(turns);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var migrator = db.GetService<IMigrator>();
        const string develop = "20261229114254_AddEnglishPracticeBankAndMockBlueprints";
        await migrator.MigrateAsync(develop);
        (await db.Database.GetAppliedMigrationsAsync()).Last().Should().Be(develop);
        await migrator.MigrateAsync();
        (await db.Database.GetAppliedMigrationsAsync()).Last().Should().Be("20261230153000_RoleplayRetry");

        var restored = await db.ExamQuestionSubmissions.OrderBy(x => x.FollowUpIndex).ToListAsync();
        restored.Select(x => x.Id).Should().Equal(turns.Select(x => x.Id));
        restored.Select(x => x.AudioHashSha256).Should().Equal(turns.Select(x => x.AudioHashSha256));
        restored.Should().OnlyContain(x => x.RoleplayResponseMode == null && x.RoleplayPlaybackState == "NOT_PLAYED");
        restored[^1].FollowUpCompensatedSeconds.Should().Be(27);
        (await db.StudentExamTickets.SingleAsync(t => t.Id == data.Ticket.Id)).FinishedRoleplayQuestionIds.Should().BeEmpty();
    }

    [Fact]
    public async Task TimedDialogue_TwentyChainedTurnsSurviveReconnectionAndFinishOnlyOnce()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        var token = OfficialExamDeviceGuard.GenerateSessionToken();
        const string device = "roleplay-test-device";
        OfficialData data;
        ExamQuestionSubmission[] turns;
        await using (var seed = database.CreateContext())
        {
            data = await TestData.OfficialAsync(seed, sharedRoleplay: true);
            data.Ticket.DeviceId = device;
            data.Ticket.DeviceLockedAt = DateTime.UtcNow.AddMinutes(-10);
            data.Ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token);
            data.Ticket.Shift.Status = ExamShiftWindow.InProgress;
            data.Ticket.Shift.IsExamPublished = true;
            data.Ticket.ExamStartedAt = DateTime.UtcNow.AddMinutes(-10);
            data.Ticket.ExamDeadlineUtc = DateTime.UtcNow.AddMinutes(20);
            turns = BuildDialogue(data, 20, "AUDIO_AND_TEXT");
            turns[6].FollowUpCompensatedSeconds = 301;
            foreach (var turn in turns)
            {
                turn.GradingStatus = "transcribed";
                turn.AudioVerifiedAt = DateTime.UtcNow;
                turn.RecordingFinalized = true;
            }
            seed.ExamQuestionSubmissions.AddRange(turns);
            await seed.SaveChangesAsync();
        }

        // Use a fresh DbContext for each Kiosk request to detect state kept only in memory.
        async Task ActAsync(RoleplayAction action, string expected)
        {
            await using var context = database.CreateContext();
            var target = action == RoleplayAction.Finish ? data.Question.Id : turns[^1].Id;
            var request = new RoleplayActionCommand(data.Ticket.StudentId, data.Ticket.Id, target, action, device, token);
            var result = await new RoleplayActionHandler(context, new NoAudioIo()).Handle(request, default);
            result.IsSuccess.Should().BeTrue(result.Error);
            result.Value.PlaybackState.Should().Be(expected);
        }

        await ActAsync(RoleplayAction.Playing, "PLAYING");
        await using (var reconnect = database.CreateContext())
        {
            var persisted = await reconnect.ExamQuestionSubmissions.OrderBy(x => x.FollowUpIndex).ToListAsync();
            persisted.Select(x => x.Id).Should().Equal(turns.Select(x => x.Id));
            persisted.Skip(1).Select(x => x.ParentSubmissionId).Should().Equal(turns.SkipLast(1).Select(x => (Guid?)x.Id));
            persisted[6].FollowUpCompensatedSeconds.Should().Be(301);
            persisted[^1].RoleplayPlaybackState.Should().Be("PLAYING");
            persisted[^1].GeneratedFollowUpAudioObjectKey.Should().Be(turns[^1].GeneratedFollowUpAudioObjectKey);
        }

        await ActAsync(RoleplayAction.Completed, "COMPLETED");
        await Task.WhenAll(ActAsync(RoleplayAction.Finish, "FINISHED"), ActAsync(RoleplayAction.Finish, "FINISHED"));

        var services = new ServiceCollection();
        services.AddScoped(_ => database.CreateContext());
        await using var provider = services.BuildServiceProvider();
        var queue = new BoundedOfficialExamGradingQueue();
        var dispatcher = new OfficialExamGradingDispatcher(provider.GetRequiredService<IServiceScopeFactory>(),
            queue, NullLogger<OfficialExamGradingDispatcher>.Instance);
        await Task.WhenAll(dispatcher.DispatchBatchAsync(default), dispatcher.DispatchBatchAsync(default));
        queue.Count.Should().Be(1);

        await using var verify = database.CreateContext();
        var ticket = await verify.StudentExamTickets.SingleAsync(t => t.Id == data.Ticket.Id);
        ticket.FinishedRoleplayQuestionIds.Should().Equal(data.Question.Id);
        ticket.SubmittedAt.Should().BeNull();
        var job = await verify.GradingJobs.SingleAsync();
        job.SubmissionId.Should().Be(turns[0].Id);
        job.AttemptCount.Should().Be(1);
        job.Status.Should().Be("processing");
        var last = await verify.ExamQuestionSubmissions.SingleAsync(x => x.Id == turns[19].Id);
        last.RoleplayPlaybackState.Should().Be("COMPLETED");
        (await verify.ExamQuestionSubmissions.CountAsync()).Should().Be(20);
    }

    [Fact]
    public async Task TimedDialogue_RejectsDuplicateTurnAndBranchingFromSameParent()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var seed = database.CreateContext();
        var data = await TestData.OfficialAsync(seed, sharedRoleplay: true);
        var turns = BuildDialogue(data, 7, "AUDIO_AND_TEXT");
        seed.AddRange(turns);
        await seed.SaveChangesAsync();

        async Task RejectAsync(int index, Guid parent, string constraint)
        {
            await using var context = database.CreateContext();
            var replay = BuildDialogue(data, index + 1, "AUDIO_AND_TEXT")[^1];
            replay.ParentSubmissionId = parent;
            context.Add(replay);
            var exception = await Assert.ThrowsAsync<DbUpdateException>(() => context.SaveChangesAsync());
            var error = Assert.IsType<PostgresException>(exception.InnerException);
            error.SqlState.Should().Be(PostgresErrorCodes.UniqueViolation);
            error.ConstraintName.Should().Be(constraint);
        }

        // Each attempt violates just one index. QuestionItemId is null in both attempts.
        await RejectAsync(6, turns[6].Id, "uq_exam_submissions_ticket_question_item_followup");
        await RejectAsync(7, turns[5].Id, "uq_exam_submissions_ticket_parent");
        await using var verify = database.CreateContext();
        (await verify.ExamQuestionSubmissions.OrderBy(x => x.FollowUpIndex).Select(x => x.Id).ToListAsync())
            .Should().Equal(turns.Select(x => x.Id));
    }

    [Fact]
    public async Task LegacyDialogue_SeventhTurnRejectedWithoutLosingEarlierAnswers()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var seed = database.CreateContext();
        var data = await TestData.OfficialAsync(seed);
        var turns = BuildDialogue(data, 7, null);
        turns[5].FollowUpCompensatedSeconds = 27;
        seed.ExamQuestionSubmissions.AddRange(turns.Take(6));
        await seed.SaveChangesAsync();
        seed.Add(turns[6]);
        var exception = await Assert.ThrowsAsync<DbUpdateException>(() => seed.SaveChangesAsync());
        var error = Assert.IsType<PostgresException>(exception.InnerException);
        error.SqlState.Should().Be(PostgresErrorCodes.CheckViolation);
        error.ConstraintName.Should().Be("ck_exam_question_submissions_follow_up_index");
        await using var verify = database.CreateContext();
        var preserved = await verify.ExamQuestionSubmissions.OrderBy(x => x.FollowUpIndex).ToListAsync();
        preserved.Select(x => x.Id).Should().Equal(turns.Take(6).Select(x => x.Id));
        preserved[^1].FollowUpCompensatedSeconds.Should().Be(27);
    }

    private static ExamQuestionSubmission[] BuildDialogue(OfficialData data, int count, string? mode)
    {
        var turns = new ExamQuestionSubmission[count];
        for (var index = 0; index < count; index++)
        {
            var row = new ExamQuestionSubmission
            {
                TicketId = data.Ticket.Id, ExamQuestionId = data.Question.Id,
                IsFollowUp = index > 0, FollowUpIndex = index, RoleplayResponseMode = mode,
                ParentSubmissionId = index == 0 ? null : turns[index - 1].Id,
                FollowUpPrompt = index == 0 ? null : turns[index - 1].GeneratedFollowUpPrompt,
                GeneratedFollowUpPrompt = $"Question {index + 1}?",
                AudioObjectKey = $"student/{index}.webm", AudioHashSha256 = index.ToString("x64")
            };
            if (mode != null)
            {
                row.GeneratedFollowUpAudioObjectKey = $"official-exams/{data.Ticket.Id:D}/roleplay/{row.Id:D}.mp3";
                if (index < count - 1) row.RoleplayPlaybackState = "COMPLETED";
            }
            turns[index] = row;
        }
        return turns;
    }

    private sealed class NoAudioIo : IStorageService
    {
        public Task<string> UploadFileAsync(Stream fileStream, string objectKey, string contentType) => throw new NotSupportedException();
        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(string objectKey, string contentType, TimeSpan expiresIn, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(string objectKey, TimeSpan expiresIn, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public Task<StorageObjectMetadata?> GetObjectMetadataAsync(string objectKey, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public Task<bool> ObjectExistsAsync(string objectKey, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public Task<bool> VerifySha256Async(string objectKey, string expectedSha256Hex, CancellationToken cancellationToken = default) => throw new NotSupportedException();
    }
}
