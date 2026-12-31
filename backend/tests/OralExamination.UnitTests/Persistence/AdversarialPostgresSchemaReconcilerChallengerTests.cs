using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Persistence;

/// <summary>
/// Empirical Adversarial Challenger Test Suite for PostgresSchemaReconciler v3 & InitialCleanBaseline.
/// Stress-tests idempotency, DDL safety, extension subtransaction guards, FK integrity, dynamic SQL parsing, and seed safety.
/// </summary>
public class AdversarialPostgresSchemaReconcilerChallengerTests
{
    private const string AssignEntCoursesMigrationId = "20261201123810_AssignEntCourses";
    private const string BaselineMigrationId = "20261201144056_InitialCleanBaseline";
    private const string AssignSeededEnglishCoursesMigrationId = "20261201145000_AssignSeededEnglishCoursesToAcademicProgram";
    private const string Mf04V4MigrationId = "20261202060757_AddMf04V4MultiArchetypeAndSlotTimers";
    private const string KioskEmergencyExitMigrationId = "20261204173942_AddKioskEmergencyExitChallenge";
    private const string AssignedExamCodeMigrationId = "20261205135105_AddAssignedExamCode";
    private const string ReloadDbMigrationId = "20261207034558_ReloadDB";
    private const string TicketCheckInPhotoMigrationId = "20261207094247_AddTicketCheckInPhoto";
    private const string PracticeLiveVoiceMigrationId = "20261209091945_AddPracticeLiveVoiceMode";
    private const string CheckInVerificationMigrationId = "20261210052744_AddShiftCheckInPhotoDirectVerificationAndFollowUpAttemptState";
    private const string PracticeLiveSummaryTextMigrationId = "20261211190106_AddPracticeLiveSummaryText";

    private static readonly string[] RequiredCompositeForeignKeys =
    [
        "fk_exam_questions_clo_course",
        "fk_exam_questions_question_type_course",
        "fk_exam_structure_slots_section_structure",
        "fk_exam_authoring_assignments_structure_course",
        "fk_exam_sets_assignment_structure",
        "fk_exam_sets_structure_course",
        "fk_session_sets_exam_set_structure_course",
        "fk_session_sets_session_semester_course",
        "fk_tickets_candidate_student"
    ];

    private static string LoadBaselineMigrationSource()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            var candidate = Path.Combine(
                dir.FullName,
                "src",
                "Infrastructure",
                "Migrations",
                $"{BaselineMigrationId}.cs");
            if (File.Exists(candidate))
            {
                return File.ReadAllText(candidate);
            }

            dir = dir.Parent;
        }

        throw new FileNotFoundException($"Could not locate {BaselineMigrationId}.cs from {AppContext.BaseDirectory}.");
    }

    [Fact(DisplayName = "ADV-SCENARIO-01: Reconciler v3 SQL is deterministic and idempotent across 10 repeated invocations")]
    public void Scenario1_ReconcilerSql_IsDeterministic_Across10RepeatedCalls()
    {
        // Act
        var baselinePre = PostgresSchemaReconciler.GetPreMigrationSql();
        var baselinePost = PostgresSchemaReconciler.GetPostMigrationSql();

        for (int i = 0; i < 10; i++)
        {
            var pre = PostgresSchemaReconciler.GetPreMigrationSql();
            var post = PostgresSchemaReconciler.GetPostMigrationSql();

            pre.Should().Be(baselinePre, "Pre-migration SQL must be purely deterministic across multiple invocations");
            post.Should().Be(baselinePost, "Post-migration SQL must be purely deterministic across multiple invocations");
        }

        // Assert all CREATE EXTENSION statements contain IF NOT EXISTS
        var createExtensionMatches = Regex.Matches(baselinePre, @"CREATE\s+EXTENSION\s+[^;]+;", RegexOptions.IgnoreCase);
        createExtensionMatches.Should().HaveCount(2);
        foreach (Match match in createExtensionMatches)
        {
            match.Value.Should().Contain("IF NOT EXISTS",
                $"Extension creation '{match.Value.Trim()}' must be guarded by IF NOT EXISTS for repeat execution");
        }

        // Assert all CREATE INDEX statements contain IF NOT EXISTS
        var createIndexMatches = Regex.Matches(baselinePost, @"CREATE\s+(?:UNIQUE\s+)?INDEX\s+([^\s]+)", RegexOptions.IgnoreCase);
        createIndexMatches.Should().HaveCountGreaterOrEqualTo(6);
        foreach (Match match in createIndexMatches)
        {
            var line = baselinePost.Substring(match.Index, Math.Min(120, baselinePost.Length - match.Index));
            line.Should().Contain("IF NOT EXISTS",
                $"Index creation statement '{line.Trim()}' must be guarded by IF NOT EXISTS for repeat execution");
        }

        // Assert table existence guards wrap every post-migration index group
        baselinePost.Should().Contain("IF to_regclass('public.users') IS NOT NULL THEN");
        baselinePost.Should().Contain("IF to_regclass('public.course_question_types') IS NOT NULL THEN");
        baselinePost.Should().Contain("IF to_regclass('public.exam_questions') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN");
    }

    [Fact(DisplayName = "ADV-SCENARIO-02: Reconciler v3 protects optional pg_trgm extension with subtransaction and emits zero unsafe NOT NULL ADD COLUMN statements")]
    public void Scenario2_OptionalExtensionSubtransactionGuard_AndNoUnsafeNotNullAddColumn()
    {
        var preSql = PostgresSchemaReconciler.GetPreMigrationSql();
        var postSql = PostgresSchemaReconciler.GetPostMigrationSql();

        // Optional pg_trgm extension must be isolated in BEGIN ... EXCEPTION WHEN OTHERS THEN NULL; END;
        preSql.Should().MatchRegex(
            @"(?is)BEGIN\s+CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+pg_trgm;\s+EXCEPTION\s+WHEN\s+OTHERS\s+THEN\s+NULL;\s+END;",
            "pg_trgm creation must be isolated in a subtransaction so hosts without contrib extension do not abort migration");

        // Post-migration SQL must never issue unguarded NOT NULL ADD COLUMN without DEFAULT
        var addColumnMatches = Regex.Matches(postSql, @"ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+([^;]+);", RegexOptions.IgnoreCase);
        var dangerousNotNullColumns = new List<string>();
        foreach (Match match in addColumnMatches)
        {
            var columnDef = match.Groups[2].Value.Trim();
            if (Regex.IsMatch(columnDef, @"\bNOT\s+NULL\b", RegexOptions.IgnoreCase) &&
                !Regex.IsMatch(columnDef, @"\bDEFAULT\b", RegexOptions.IgnoreCase))
            {
                dangerousNotNullColumns.Add(match.Value);
            }
        }

        dangerousNotNullColumns.Should().BeEmpty(
            "Adding a NOT NULL column without DEFAULT to an existing populated table will fail with 23502.");
    }

    [Fact(DisplayName = "ADV-SCENARIO-03: InitialCleanBaseline enforces full FK and composite-FK integrity across 50 tables and subtransaction-guards pg_trgm")]
    public void Scenario3_InitialCleanBaseline_EnforcesForeignKeysCompositeKeysAndExtensionGuards()
    {
        var baselineSource = LoadBaselineMigrationSource();

        var fkCount = Regex.Matches(baselineSource, @"table\.ForeignKey\(", RegexOptions.None).Count;
        fkCount.Should().BeGreaterOrEqualTo(60, "Clean-slate 50-table 3NF schema must enforce referential integrity across all entities");

        foreach (var compositeFk in RequiredCompositeForeignKeys)
        {
            baselineSource.Should().Contain(
                $"name: \"{compositeFk}\"",
                because: $"composite FK '{compositeFk}' is required to enforce tenant/course/structure/session ownership invariants in 3NF");
        }

        baselineSource.Should().Contain("CREATE EXTENSION IF NOT EXISTS pgcrypto;");
        baselineSource.Should().MatchRegex(
            @"(?is)BEGIN\s+CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+pg_trgm;\s+EXCEPTION\s+WHEN\s+OTHERS\s+THEN\s+NULL;\s+END;?");
        baselineSource.Should().Contain("IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN");
    }

    [Fact(DisplayName = "ADV-SCENARIO-04: Baseline + additive MF-04 v4.1 migration generate reversible SQL with PG 16 NULLS NOT DISTINCT & fillfactor=80")]
    public void Scenario4_SingleSquashedBaseline_GeneratesReversibleSql_AndBackfillIsIdempotent()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseNpgsql("Host=localhost;Database=oral_exam_adv_reconciler;Username=postgres;Password=postgres")
            .Options;
        using var db = new OralExamDbContext(options);

        var migrations = db.Database.GetMigrations().ToList();
        migrations.Should().Equal(
            AssignEntCoursesMigrationId,
            BaselineMigrationId,
            AssignSeededEnglishCoursesMigrationId,
            Mf04V4MigrationId,
            KioskEmergencyExitMigrationId,
            AssignedExamCodeMigrationId,
            ReloadDbMigrationId,
            TicketCheckInPhotoMigrationId,
            PracticeLiveVoiceMigrationId,
            CheckInVerificationMigrationId,
            "20261211093653_AddShiftKioskPolicyColumns",
            PracticeLiveSummaryTextMigrationId,
            "20261213124131_AddShiftFocusMonitoring",
            "20261213193738_PreserveLockedTicketDeviceBindings",
            "20261215095929_AddMissingAnswerAppealScope",
            "20261216020608_AddSlotPresentationRules",
            "20261216025759_AddShiftGradingFinalizedAt",
            "20261217083840_AddPronunciationAssessmentsAndBlueprintRules",
            "20261217144432_RecordingPolicyAndDeferredGrading",
            "20261218084812_RequireWordPronunciationReview",
            "20261218120022_RecordingTakeChoices",
            "20261218160050_ShiftExamDistribution",
            "20261219061907_ExamRecovery",
            "20261219063721_IndependentOfficialBlueprints",
            "20261219083237_TicketResumeApproval",
            "20261221065317_DropUniqueOfficialExamSessionSemesterCourseAttempt",
            "20261221065440_AddBlueprintRubricsAndBandDescriptors",
            "20261222044127_RestoreUniqueOfficialExamSessionSemesterCourseAttempt",
            "20261222115647_EnforceSingleActiveOfficialBlueprintPerCourse",
            "20261222143000_FollowUpVoiceWait",
            "20261226100000_ResultSections",
            "20261226110000_RemovePracticeSections",
            "20261228100000_AppealAnswerScores",
            "20261229114254_AddEnglishPracticeBankAndMockBlueprints",
            "20261229140000_InClassSuspension",
            "20261230120000_TimeBasedRoleplay",
            "20261230153000_RoleplayRetry",
            "20261231100000_MockExamGradingClaim",
            "20270101090000_ExamPartProgress",
            "20270101100000_ClozeAudio",
            "20270101110000_InClassWritingDrafts");

        var migrator = db.GetService<IMigrator>();
        var upSql = migrator.GenerateScript(fromMigration: Migration.InitialDatabase, toMigration: migrations[^1]);
        var v4DeltaSql = migrator.GenerateScript(fromMigration: BaselineMigrationId, toMigration: Mf04V4MigrationId);
        var downSql = migrator.GenerateScript(fromMigration: migrations[^1], toMigration: Migration.InitialDatabase);
        const string beforeRoleplay = "20261229140000_InClassSuspension";
        const string roleplay = "20261230120000_TimeBasedRoleplay";
        const string roleplayRetry = "20261230153000_RoleplayRetry";
        var retryUp = migrator.GenerateScript(roleplay, roleplayRetry);
        retryUp.Should().Contain("roleplay_retry_attempts BETWEEN 0 AND 2").And.Contain("pending_roleplay_prompt");
        migrator.GenerateScript(roleplayRetry, roleplay).Should().Contain("Cannot discard saved Roleplay retry progress");
        var roleplayUp = migrator.GenerateScript(beforeRoleplay, roleplay);
        roleplayUp.Should().Contain("finished_roleplay_question_ids")
            .And.Contain("ck_exam_question_submissions_roleplay");
        var roleplayDown = migrator.GenerateScript(roleplay, beforeRoleplay);
        roleplayDown.Should().Contain("Rollback blocked: time-based roleplay is in use")
            .And.Contain("follow_up_index <= 5");
        const string beforeVoiceWait = "20261222115647_EnforceSingleActiveOfficialBlueprintPerCourse";
        const string voiceWait = "20261222143000_FollowUpVoiceWait";
        var resultAndAppealSql = migrator.GenerateScript(voiceWait, migrations[^1]);
        resultAndAppealSql.Should().Contain("ALTER TABLE practice_sessions ADD result_sections jsonb");
        resultAndAppealSql.Should().NotContain("DROP COLUMN result_sections");
        resultAndAppealSql.Should().Contain("ALTER TABLE appeal_requests ADD answer_scores jsonb");
        downSql.Should().Contain("ALTER TABLE appeal_requests DROP COLUMN answer_scores");

        var voiceWaitUp = migrator.GenerateScript(beforeVoiceWait, voiceWait);
        var voiceWaitDown = migrator.GenerateScript(voiceWait, beforeVoiceWait);

        voiceWaitUp.Should().Contain("follow_up_compensated_seconds <= 27");
        voiceWaitDown.Should().Contain("follow_up_compensated_seconds <= 15");

        upSql.Should().Contain("CREATE TABLE course_question_types");
        upSql.Should().Contain("CREATE TABLE official_exam_session_sets");
        upSql.Should().Contain("CREATE TABLE ticket_section_states");
        upSql.Should().Contain("CREATE TABLE exam_question_items");
        upSql.Should().Contain("CREATE TABLE ticket_slot_states");
        upSql.Should().Contain("CREATE TABLE kiosk_emergency_exit_challenges");
        upSql.Should().Contain("CREATE TABLE practice_question_items");
        upSql.Should().Contain("CREATE TABLE in_class_shift_type_allocations");
        upSql.Should().Contain("CREATE TABLE in_class_shift_selected_questions");
        upSql.Should().Contain("selected_question_type_ids");
        upSql.Should().Contain("ck_users_role");
        upSql.Should().Contain("ix_practice_sessions_student_course_mode_started");
        upSql.Should().Contain("ck_practice_sessions_live_fields");
        upSql.Should().Contain("ck_courses_max_live_practice_per_day");
        upSql.Should().Contain("live_transcript_json");
        upSql.Should().Contain("live_summary_text");
        upSql.Should().Contain("ADD allow_multiple_displays");
        upSql.Should().Contain("ADD enforce_unique_device");
        upSql.Should().Contain("ADD enable_keyboard_lockdown");
        upSql.Should().Contain("ADD enable_focus_monitoring");
        upSql.Should().Contain("ADD item_groups_json jsonb");
        upSql.Should().Contain("ADD roleplay_rules_json jsonb");
        downSql.Should().Contain("DROP COLUMN item_groups_json");
        downSql.Should().Contain("DROP COLUMN roleplay_rules_json");
        upSql.Should().Contain("status IN ('SCHEDULED', 'IN_PROGRESS', 'LOCKED')");
        upSql.Should().Contain("Practice:LiveEnabled");
        v4DeltaSql.Should().Contain("NULLS NOT DISTINCT");
        v4DeltaSql.Should().Contain("fillfactor=80");
        v4DeltaSql.Should().NotContain("DROP TABLE");
        v4DeltaSql.Should().NotContain("DROP COLUMN");
        downSql.Should().Contain("DROP TABLE users");
        downSql.Should().Contain("DROP TABLE official_exam_session_sets");
        downSql.Should().Contain("DROP TABLE ticket_slot_states");
        downSql.Should().Contain("DROP TABLE exam_question_items");
        downSql.Should().Contain("DROP TABLE kiosk_emergency_exit_challenges");
        downSql.Should().Contain("DROP INDEX ix_practice_sessions_student_course_mode_started");
        downSql.Should().Contain("DROP COLUMN live_summary_text");
        downSql.Should().Contain("DROP COLUMN allow_multiple_displays");
        downSql.Should().Contain("DROP COLUMN enforce_unique_device");
        downSql.Should().Contain("DROP COLUMN enable_keyboard_lockdown");
        downSql.Should().Contain("DROP COLUMN enable_focus_monitoring");
        downSql.Should().Contain("DROP COLUMN live_quota_refunded");
        downSql.Should().Contain("DROP COLUMN max_live_practice_per_day");

        var postSql = PostgresSchemaReconciler.GetPostMigrationSql();
        postSql.Should().NotContain("__EFMigrationsHistory",
            "Clean-slate v3/v4 uses EF Core native migration history instead of manual __EFMigrationsHistory inserts");
        postSql.Should().Contain("INSERT INTO question_review_request_items");
        postSql.Should().Contain("ON CONFLICT DO NOTHING;");
    }

    [Fact(DisplayName = "ADV-PARSER-05: All DML statements inside PL/pgSQL must use dynamic EXECUTE to prevent plan cache failures")]
    public void Adversarial_DmlStatements_MustUseDynamicExecute_ToPreventPostgresPlanCacheErrors()
    {
        var sql = PostgresSchemaReconciler.GetPostMigrationSql();

        // Extract lines inside the DO $reconcile_post$ block
        var blockEnd = sql.IndexOf("$reconcile_post$;", StringComparison.Ordinal);
        blockEnd.Should().BeGreaterThan(0);
        var block = sql[..blockEnd];
        var lines = block.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);

        var staticDmlViolations = new List<string>();

        foreach (var rawLine in lines)
        {
            var line = rawLine.Trim();

            // Look for unquoted INSERT or UPDATE that is not part of EXECUTE '...'
            if ((line.StartsWith("INSERT INTO", StringComparison.OrdinalIgnoreCase) ||
                 line.StartsWith("UPDATE ", StringComparison.OrdinalIgnoreCase)) &&
                !line.StartsWith("EXECUTE", StringComparison.OrdinalIgnoreCase))
            {
                // Exclude comment lines
                if (!line.StartsWith("--"))
                {
                    staticDmlViolations.Add(line);
                }
            }
        }

        staticDmlViolations.Should().BeEmpty(
            "Static DML statements (INSERT/UPDATE) referencing newly added columns within the same PL/pgSQL block " +
            "cause compile-time 42703 (column does not exist) errors in PostgreSQL. All DML must use dynamic EXECUTE. " +
            $"Violations: {string.Join(" | ", staticDmlViolations)}");
    }

    [Fact(DisplayName = "ADV-SEED-06: Reconciler must never overwrite must_change_password = FALSE or seed hardcoded user IDs in Production")]
    public void Adversarial_Reconciler_MustNeverOverwrite_AdminMustChangePassword()
    {
        var sql = PostgresSchemaReconciler.GetPostMigrationSql();

        sql.Should().NotContain("must_change_password = FALSE",
            "Production admin bootstrap relies on MustChangePassword = true and must never be silently cleared by startup reconciliation");
        sql.Should().NotContain("00000000-0000-0000-0000-000000000001");
        sql.Should().NotContain("00000000-0000-0000-0000-000000000002");
        sql.Should().NotContain("admin@fpt.edu.vn");
        sql.Should().NotMatchRegex(@"(?i)SET\s+must_change_password\s*=\s*FALSE");
        sql.Should().NotContain("EXECUTE 'UPDATE users");
    }
}
