using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using OralExamination.Infrastructure.Persistence;
using OralExamination.IntegrationTests.Support;
using Xunit;

namespace OralExamination.IntegrationTests.Persistence;

[Collection(PostgresCollection.Name)]
[Trait("Category", "PostgresIntegration")]
public sealed class Milestone6Migration15AndSqlIdempotencyPostgresTests(PostgresFixture fixture)
{
    private static string ResolveSqlScriptPath(string fileName)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            var candidate = Path.Combine(dir.FullName, "ops", "sql", fileName);
            if (File.Exists(candidate))
            {
                return candidate;
            }
            dir = dir.Parent;
        }

        throw new FileNotFoundException($"Could not locate ops/sql/{fileName} walking up from {AppContext.BaseDirectory}.");
    }

    [Fact]
    public async Task Migration15_AddsJsonbPresentationColumns_AndReconcilerFailsClosedWhenMissing()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using var context = database.CreateContext();

        // 1. Migration #15 is applied and columns exist as nullable jsonb
        var applied = await context.Database.GetAppliedMigrationsAsync();
        applied.Should().Contain("20261216020608_AddSlotPresentationRules");

        var conn = (NpgsqlConnection)context.Database.GetDbConnection();
        await conn.OpenAsync();

        var columns = new Dictionary<string, (string DataType, string IsNullable)>(StringComparer.OrdinalIgnoreCase);
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT column_name, data_type, is_nullable
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'exam_structure_slots'
                  AND column_name IN ('item_groups_json', 'roleplay_rules_json');
                """;
            await using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                columns[reader.GetString(0)] = (reader.GetString(1), reader.GetString(2));
            }
        }

        columns.Should().ContainKey("item_groups_json");
        columns["item_groups_json"].DataType.Should().Be("jsonb");
        columns["item_groups_json"].IsNullable.Should().Be("YES");
        columns.Should().ContainKey("roleplay_rules_json");
        columns["roleplay_rules_json"].DataType.Should().Be("jsonb");
        columns["roleplay_rules_json"].IsNullable.Should().Be("YES");

        await PostgresSchemaReconciler.VerifyOfficialExamSchemaInvariantsAsync(context);

        // 2. Fail-closed probe: dropping item_groups_json must cause VerifyOfficialExamSchemaInvariantsAsync to throw
        await using (var dropCmd = conn.CreateCommand())
        {
            dropCmd.CommandText = "ALTER TABLE public.exam_structure_slots DROP COLUMN item_groups_json;";
            await dropCmd.ExecuteNonQueryAsync();
        }

        var act = () => PostgresSchemaReconciler.VerifyOfficialExamSchemaInvariantsAsync(context);
        (await act.Should().ThrowAsync<InvalidOperationException>())
            .Which.Message.Should().Contain("item_groups_json");
    }

    [Fact]
    public async Task OfficialPenSyncAndStagingSqlScripts_RunTwiceIdempotentlyPostMigration15_PreservePresentationRulesAndInactiveStaging()
    {
        await using var database = await fixture.CreateDatabaseAsync();
        await using (var seedCtx = database.CreateContext())
        {
            await DevelopmentDataSeeder.SeedAsync(seedCtx);
        }

        var syncSql = await File.ReadAllTextAsync(ResolveSqlScriptPath("sync_official_exam_pen_and_bank.sql"));
        var stageSql = await File.ReadAllTextAsync(ResolveSqlScriptPath("stage_pen_integrated_v1.sql"));

        await using var verifyCtx = database.CreateContext();
        var conn = (NpgsqlConnection)verifyCtx.Database.GetDbConnection();
        await conn.OpenAsync();

        // Execute sync_official_exam_pen_and_bank.sql twice (idempotent)
        for (var pass = 1; pass <= 2; pass++)
        {
            await using var syncCmd = conn.CreateCommand();
            syncCmd.CommandTimeout = 120;
            syncCmd.CommandText = syncSql;
            await syncCmd.ExecuteNonQueryAsync();
        }

        // Execute stage_pen_integrated_v1.sql twice (idempotent)
        for (var pass = 1; pass <= 2; pass++)
        {
            await using var stageCmd = conn.CreateCommand();
            stageCmd.CommandTimeout = 120;
            stageCmd.CommandText = stageSql;
            await stageCmd.ExecuteNonQueryAsync();
        }

        // Verify staging blueprints remain strictly is_active = false (exactly 6 ENT courses, 0 active)
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT count(*) FILTER (WHERE is_active = FALSE),
                       count(*) FILTER (WHERE is_active = TRUE)
                FROM public.exam_structures
                WHERE name LIKE 'PEN Integrated v1 - %';
                """;
            await using var reader = await cmd.ExecuteReaderAsync();
            (await reader.ReadAsync()).Should().BeTrue();
            reader.GetInt64(0).Should().Be(6);
            reader.GetInt64(1).Should().Be(0);
        }

        // Verify item_groups_json populated on LISTENING_SPEAKING and roleplay_rules_json populated on AI_ROLEPLAY
        // for both active ENT PEN blueprints and staged inactive blueprints
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT count(*)
                FROM public.exam_structure_slots sl
                JOIN public.exam_structures es ON es.id = sl.structure_id
                JOIN public.courses c ON c.id = es.course_id
                JOIN public.course_question_types qt ON qt.id = sl.question_type_id
                WHERE c.code IN ('ENT001','ENT104','ENT203','ENT303','ENT403','ENT503')
                  AND es.structure_kind = 'OFFICIAL'
                  AND (es.is_active = TRUE OR es.name LIKE 'PEN Integrated v1 - %')
                  AND qt.code = 'LISTENING_SPEAKING'
                  AND sl.item_groups_json IS NOT NULL;
                """;
            var listeningWithGroups = Convert.ToInt64(await cmd.ExecuteScalarAsync());
            listeningWithGroups.Should().Be(12);
        }

        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT count(*)
                FROM public.exam_structure_slots sl
                JOIN public.exam_structures es ON es.id = sl.structure_id
                JOIN public.courses c ON c.id = es.course_id
                JOIN public.course_question_types qt ON qt.id = sl.question_type_id
                WHERE c.code IN ('ENT001','ENT104','ENT203','ENT303','ENT403','ENT503')
                  AND es.structure_kind = 'OFFICIAL'
                  AND (es.is_active = TRUE OR es.name LIKE 'PEN Integrated v1 - %')
                  AND qt.code = 'AI_ROLEPLAY'
                  AND sl.roleplay_rules_json IS NOT NULL;
                """;
            var roleplayWithRules = Convert.ToInt64(await cmd.ExecuteScalarAsync());
            roleplayWithRules.Should().Be(12);
        }
    }
}
