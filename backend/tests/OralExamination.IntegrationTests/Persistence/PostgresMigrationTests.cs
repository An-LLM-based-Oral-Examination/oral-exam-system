using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class PostgresMigrationTests(PostgresFixture fixture)
{
    [Fact]
    public async Task CleanBaselineMigration_HasZeroSampleCredentials_AndPreservesRealUserOnRerun()
    {
        await using var database = await fixture.CreateDatabaseAsync(migrate: false);
        await using (var init = database.CreateContext())
        {
            await init.Database.MigrateAsync();
        }

        // Clean baseline migration must NEVER seed hardcoded demo/sample users
        await using (var checkEmpty = database.CreateContext())
        {
            (await checkEmpty.Users.CountAsync()).Should().Be(0);
        }

        await database.ExecuteAsync("""
            INSERT INTO users (id, email, full_name, username, role, password_hash,
                must_change_password, is_active, auth_version, created_at, updated_at)
            VALUES ('22222222-2222-4222-8222-222222222222', 'real-user@example.test',
                'Real user', 'real-user', 'lecturer', 'private-real-hash', FALSE, TRUE, 5, NOW(), NOW());
            """);

        await using var current = database.CreateContext();
        await current.Database.MigrateAsync();
        await PostgresSchemaReconciler.ReconcilePostMigrationAsync(current);

        var real = await current.Users.SingleAsync(user => user.Id == Guid.Parse("22222222-2222-4222-8222-222222222222"));
        real.IsActive.Should().BeTrue();
        real.PasswordHash.Should().Be("private-real-hash");
        real.MustChangePassword.Should().BeFalse();
        real.AuthVersion.Should().Be(5);
    }

    [Fact]
    public async Task CleanBaselineWithReconciler_VerifiesSchemaAndPreservesExistingData()
    {
        await using var database = await fixture.CreateDatabaseAsync(migrate: false);
        await using (var initial = database.CreateContext())
        {
            await initial.Database.MigrateAsync();
        }

        await database.ExecuteAsync("CREATE TABLE upgrade_probe (value integer); INSERT INTO upgrade_probe VALUES (42)");
        await using (var current = database.CreateContext())
        {
            await current.Database.MigrateAsync();
            await PostgresSchemaReconciler.ReconcilePostMigrationAsync(current);
            await PostgresSchemaReconciler.VerifyPracticeAnswersUniqueConstraintsAsync(current);
            await PostgresSchemaReconciler.VerifyOfficialExamSchemaInvariantsAsync(current);
            (await current.Database.GetPendingMigrationsAsync()).Should().BeEmpty();
        }

        (await database.ScalarAsync<int>("SELECT value FROM upgrade_probe")).Should().Be(42);
        (await database.ScalarAsync<long>("SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='classes' AND column_name='join_code'"))
            .Should().Be(1);
        (await database.ScalarAsync<long>("SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='courses' AND column_name='mock_exam_duration_minutes'"))
            .Should().Be(1);
    }

    [Fact]
    public async Task EmptyDatabase_AllProductionMigrationsApply_AndSecondApplyIsIdempotent()
    {
        await using var database = await fixture.CreateDatabaseAsync(migrate: false);
        await using var context = database.CreateContext();
        var expected = context.Database.GetMigrations().ToArray();
        expected.Should().Contain("20261205135105_AddAssignedExamCode");
        expected.Should().Contain("20261207094247_AddTicketCheckInPhoto");
        expected.Should().Contain(m => m.EndsWith("_AddPracticeLiveVoiceMode", StringComparison.Ordinal));

        await context.Database.MigrateAsync();
        await PostgresSchemaReconciler.ReconcilePostMigrationAsync(context);
        (await context.Database.GetAppliedMigrationsAsync()).Should().Equal(expected);
        await context.Database.MigrateAsync();

        (await context.Database.GetAppliedMigrationsAsync()).Should().Equal(expected);
        (await context.Database.GetPendingMigrationsAsync()).Should().BeEmpty();
        (await database.ScalarAsync<string>("SHOW server_version")).Should().StartWith("16.");

        var seededLiveConfigKeys = await context.SystemConfigs
            .AsNoTracking()
            .Where(c => c.Key.StartsWith("Practice:Live"))
            .Select(c => c.Key)
            .ToListAsync();
        seededLiveConfigKeys.Should().BeEquivalentTo(new[]
        {
            "Practice:LiveEnabled",
            "Practice:LiveMaxSessionsPerCoursePerDay",
            "Practice:LiveMaxDurationSeconds",
            "Practice:LiveIdleTimeoutSeconds",
            "Practice:LiveMaxOffTopicStrikes"
        });
    }

    [Fact]
    public async Task SeparateTestDatabases_DoNotShareRecords()
    {
        await using var first = await fixture.CreateDatabaseAsync(migrate: false);
        await using var second = await fixture.CreateDatabaseAsync(migrate: false);
        await first.ExecuteAsync("CREATE TABLE isolation_probe (value integer); INSERT INTO isolation_probe VALUES (42)");

        (await first.ScalarAsync<long>("SELECT count(*) FROM isolation_probe")).Should().Be(1);
        (await second.ScalarAsync<long>("SELECT count(*) FROM information_schema.tables WHERE table_name = 'isolation_probe'"))
            .Should().Be(0);
    }

    [Fact]
    public async Task AppealWorkflowSchema_EnforcesVarchar40AndFiveStepStatusConstraint()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        (await database.ScalarAsync<int>("SELECT character_maximum_length FROM information_schema.columns WHERE table_name='appeal_requests' AND column_name='status'"))
            .Should().Be(40);

        Guid appealId;
        await using (var seedContext = database.CreateContext())
        {
            var official = await TestData.OfficialAsync(seedContext);
            var appeal = new AppealRequest
            {
                TicketId = official.Ticket.Id,
                StudentId = official.Academic.Student.Id,
                SessionId = official.Ticket.Shift.SessionId,
                Reason = "Baseline constraint verification",
                Status = AppealStatus.SubmittedToExamOffice,
                AssignedTo = official.Academic.Lecturer.Id
            };
            seedContext.AppealRequests.Add(appeal);
            await seedContext.SaveChangesAsync();
            appealId = appeal.Id;
        }

        var invalidWrite = async () => await database.ExecuteAsync(
            $"UPDATE appeal_requests SET status='PENDING' WHERE id='{appealId}'");
        (await invalidWrite.Should().ThrowAsync<PostgresException>()).Which.SqlState
            .Should().Be(PostgresErrorCodes.CheckViolation);
    }

    [Fact]
    public async Task AiEvaluations_PartialUniqueIndexesExistAcrossAllFourFlows_AndRejectDuplicates()
    {
        await using var database = await fixture.CreateDatabaseAsync();

        foreach (var indexName in new[]
        {
            "uq_ai_evaluations_practice_answer",
            "uq_ai_evaluations_mock_exam_answer",
            "uq_ai_evaluations_in_class_submission",
            "uq_ai_evaluations_exam_submission"
        })
        {
            var indexDef = await database.ScalarAsync<string>(
                $"SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'ai_evaluations' AND indexname = '{indexName}'");
            indexDef.Should().Contain("CREATE UNIQUE INDEX");
            indexDef.Should().Contain("IS NOT NULL");
        }

        await using var context = database.CreateContext();
        var official = await TestData.OfficialAsync(context);
        var submission = new ExamQuestionSubmission
        {
            TicketId = official.Ticket.Id,
            ExamQuestionId = official.Question.Id,
            TranscriptWhisper = "Sample answer",
            GradingStatus = "ai_graded"
        };
        context.ExamQuestionSubmissions.Add(submission);
        context.AiEvaluations.Add(new AiEvaluation
        {
            AnswerType = "exam",
            StudentId = official.Academic.Student.Id,
            ExamSubmission = submission,
            TotalScore = 8.00m,
            Feedback = "First evaluation"
        });
        await context.SaveChangesAsync();

        context.AiEvaluations.Add(new AiEvaluation
        {
            AnswerType = "exam",
            StudentId = official.Academic.Student.Id,
            ExamSubmissionId = submission.Id,
            TotalScore = 9.00m,
            Feedback = "Duplicate evaluation"
        });

        var dupWrite = async () => await context.SaveChangesAsync();
        (await dupWrite.Should().ThrowAsync<DbUpdateException>())
            .Which.InnerException.Should().BeOfType<PostgresException>()
            .Which.SqlState.Should().Be(PostgresErrorCodes.UniqueViolation);
    }
}
