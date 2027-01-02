using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Persistence;

public class PostgresSchemaReconcilerTests
{
    private readonly string[] _expectedCoreTables =
    [
        "academic_programs",
        "course_offerings",
        "course_clos",
        "course_lecturers",
        "in_class_exam_shifts",
        "in_class_shift_passwords",
        "in_class_shift_participants",
        "in_class_exam_submissions",
        "exam_anti_cheat_logs",
        "notifications",
        "course_question_types",
        "exam_structure_sections",
        "exam_structure_slots",
        "official_exam_session_sets",
        "ticket_section_states",
        "official_exam_candidates"
    ];

    private readonly string[] _expectedColumns =
    [
        "academic_program_id",
        "course_offering_id",
        "processing_started_at",
        "status",
        "must_change_password",
        "flow_type",
        "managed_by_role",
        "structure_kind",
        "question_type_id",
        "is_paper_copy",
        "session_set_id"
    ];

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

        throw new FileNotFoundException($"Could not locate baseline migration {BaselineMigrationId}.cs from {AppContext.BaseDirectory}.");
    }

    [Fact]
    public void GetPreMigrationSql_ShouldContainIdempotentExtensionsAndSubtransactionHandling()
    {
        // Act
        var preSql = PostgresSchemaReconciler.GetPreMigrationSql();
        var baselineSource = LoadBaselineMigrationSource();

        // Assert
        preSql.Should().NotBeNullOrWhiteSpace();
        preSql.Should().Contain("DO $reconcile_pre$");
        preSql.Should().Contain("CREATE EXTENSION IF NOT EXISTS pgcrypto;");
        preSql.Should().Contain("CREATE EXTENSION IF NOT EXISTS pg_trgm;");
        preSql.Should().Contain("EXCEPTION WHEN OTHERS THEN NULL;");
        preSql.Should().Contain("$reconcile_pre$;");

        baselineSource.Should().Contain("ck_users_role");
        baselineSource.Should().Contain("'admin'");
        baselineSource.Should().Contain("'department_head'");
        baselineSource.Should().Contain("'examination_officer'");
        baselineSource.Should().Contain("'lecturer'");
        baselineSource.Should().Contain("'proctor'");
        baselineSource.Should().Contain("'student'");
    }

    [Fact]
    public void GetPostMigrationSql_ShouldGuardRealTables_AndBaselineShouldCreateAllCoreTables()
    {
        // Act
        var postSql = PostgresSchemaReconciler.GetPostMigrationSql();
        var baselineSource = LoadBaselineMigrationSource();

        // Assert
        postSql.Should().Contain("DO $reconcile_post$");
        postSql.Should().Contain("IF to_regclass('public.users') IS NOT NULL THEN");
        postSql.Should().Contain("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email_lower ON users (lower(email));");
        postSql.Should().Contain("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username_lower ON users (lower(username)) WHERE username IS NOT NULL;");
        postSql.Should().Contain("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_student_code_lower ON users (lower(student_code)) WHERE student_code IS NOT NULL;");
        postSql.Should().Contain("IF to_regclass('public.course_question_types') IS NOT NULL THEN");
        postSql.Should().Contain("uq_course_question_types_course_name_ci");
        postSql.Should().Contain("IF to_regclass('public.exam_structures') IS NOT NULL THEN");
        postSql.Should().Contain("DROP INDEX IF EXISTS uq_exam_structures_active_official_group;");
        postSql.Should().Contain("uq_exam_structures_active_official_course");
        postSql.Should().Contain("IF to_regclass('public.exam_questions') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN");
        postSql.Should().Contain("ix_exam_questions_content_trgm");
        postSql.Should().Contain("ix_exam_questions_title_trgm");

        foreach (var tableName in _expectedCoreTables)
        {
            baselineSource.Should().Contain($"name: \"{tableName}\"",
                because: $"table {tableName} must be created by InitialCleanBaseline to prevent schema drift HTTP 500");
        }
    }

    [Fact]
    public void GetPreAndPostMigrationSql_ShouldBeSafeForExecuteSqlRawCompositeFormatting()
    {
        // Arrange
        var preSql = PostgresSchemaReconciler.GetPreMigrationSql();
        var postSql = PostgresSchemaReconciler.GetPostMigrationSql();

        // Act
        Action formatPre = () => string.Format(CultureInfo.InvariantCulture, preSql, Array.Empty<object>());
        Action formatPost = () => string.Format(CultureInfo.InvariantCulture, postSql, Array.Empty<object>());

        // Assert
        formatPre.Should().NotThrow(
            "ExecuteSqlRawAsync parses braces as composite-format placeholders even when no SQL parameters are supplied");
        formatPost.Should().NotThrow(
            "ExecuteSqlRawAsync parses braces as composite-format placeholders even when no SQL parameters are supplied");
    }

    [Fact]
    public void InitialCleanBaseline_ShouldContainAllRequiredExtensionColumns()
    {
        // Act
        var baselineSource = LoadBaselineMigrationSource();

        // Assert
        foreach (var column in _expectedColumns)
        {
            baselineSource.Should().Contain($"{column} = table.Column<",
                because: $"column {column} is required by API queries to prevent undefined column errors");
        }
    }

    [Fact]
    public void EfModel_ShouldDiscoverBaselineAndAdditiveV4Migration_AndPostSqlBackfillIsIdempotent()
    {
        // Arrange
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseNpgsql("Host=localhost;Database=oral_exam_reconciler_test;Username=postgres;Password=postgres")
            .Options;
        using var db = new OralExamDbContext(options);

        // Act
        var migrations = db.Database.GetMigrations().ToList();
        var postSql = PostgresSchemaReconciler.GetPostMigrationSql();

        // Assert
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
        postSql.Should().Contain("INSERT INTO question_review_request_items");
        postSql.Should().Contain("ON CONFLICT DO NOTHING;");
        postSql.Should().NotContain("__EFMigrationsHistory");
    }

    [Fact]
    public void GetPostMigrationSql_ShouldNotOverwriteAdminMustChangePassword_AndBaselineShouldDefineAppealVarchar40AndAiEvalIndexes()
    {
        // Act
        var postSql = PostgresSchemaReconciler.GetPostMigrationSql();
        var baselineSource = LoadBaselineMigrationSource();

        // Assert
        postSql.Should().NotContain("must_change_password = FALSE");
        postSql.Should().NotContain("00000000-0000-0000-0000-000000000001");
        postSql.Should().NotContain("admin@fpt.edu.vn");

        baselineSource.Should().Contain("status = table.Column<string>(type: \"character varying(40)\", maxLength: 40, nullable: false, defaultValue: \"SUBMITTED_TO_EXAM_OFFICE\")");
        baselineSource.Should().Contain("name: \"uq_ai_evaluations_practice_answer\"");
        baselineSource.Should().Contain("name: \"uq_ai_evaluations_mock_exam_answer\"");
        baselineSource.Should().Contain("name: \"uq_ai_evaluations_in_class_submission\"");
        baselineSource.Should().Contain("name: \"uq_ai_evaluations_exam_submission\"");
    }

    [Fact]
    public async Task ReconcilerFailClosedProbes_ShouldSafelyNoOpOnNonRelationalContext()
    {
        // Arrange
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"reconciler-noop-{Guid.NewGuid():N}")
            .Options;
        await using var db = new OralExamDbContext(options);

        // Act
        Func<Task> runAll = async () =>
        {
            await PostgresSchemaReconciler.ReconcilePreMigrationAsync(db);
            await PostgresSchemaReconciler.ReconcilePostMigrationAsync(db);
            await PostgresSchemaReconciler.ValidatePracticeAnswersUniquePreflightAsync(db);
            await PostgresSchemaReconciler.VerifyPracticeAnswersUniqueConstraintsAsync(db);
            await PostgresSchemaReconciler.VerifyOfficialExamSchemaInvariantsAsync(db);
            await PostgresSchemaReconciler.VerifyPracticeLiveVoiceSchemaInvariantsAsync(db);
            await PostgresSchemaReconciler.VerifyEnglishPracticeBankSchemaInvariantsAsync(db);
            await PostgresSchemaReconciler.VerifyWave4AndRoleplaySchemaInvariantsAsync(db);
        };

        // Assert
        await runAll.Should().NotThrowAsync();
    }

    [Fact]
    public void ReconcilerSource_ShouldProbeKioskEmergencyExitChallengesTableAndIndexes()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        string? reconcilerSource = null;
        string? migrationSource = null;
        while (dir is not null)
        {
            var reconcilerCandidate = Path.Combine(
                dir.FullName,
                "src",
                "Infrastructure",
                "Persistence",
                "PostgresSchemaReconciler.cs");
            var migrationCandidate = Path.Combine(
                dir.FullName,
                "src",
                "Infrastructure",
                "Migrations",
                $"{KioskEmergencyExitMigrationId}.cs");
            if (File.Exists(reconcilerCandidate) && File.Exists(migrationCandidate))
            {
                reconcilerSource = File.ReadAllText(reconcilerCandidate);
                migrationSource = File.ReadAllText(migrationCandidate);
                break;
            }

            dir = dir.Parent;
        }

        reconcilerSource.Should().NotBeNullOrWhiteSpace();
        migrationSource.Should().NotBeNullOrWhiteSpace();

        reconcilerSource.Should().Contain("60 bảng 3NF");
        reconcilerSource.Should().Contain("VerifyEnglishPracticeBankSchemaInvariantsAsync");
        reconcilerSource.Should().Contain("\"practice_question_items\"");
        reconcilerSource.Should().Contain("\"in_class_shift_type_allocations\"");
        reconcilerSource.Should().Contain("\"in_class_shift_selected_questions\"");
        reconcilerSource.Should().Contain("\"pronunciation_assessments\"");
        reconcilerSource.Should().Contain("\"kiosk_emergency_exit_challenges\"");
        reconcilerSource.Should().Contain("(\"kiosk_emergency_exit_challenges\", \"ux_kiosk_exit_challenges_hash\", true)");
        reconcilerSource.Should().Contain("(\"kiosk_emergency_exit_challenges\", \"ix_kiosk_exit_challenges_ticket_expires\", false)");

        migrationSource.Should().Contain("name: \"kiosk_emergency_exit_challenges\"");
        migrationSource.Should().Contain("name: \"ux_kiosk_exit_challenges_hash\"");
        migrationSource.Should().Contain("name: \"ix_kiosk_exit_challenges_ticket_expires\"");

        reconcilerSource.Should().Contain("VerifyPracticeLiveVoiceSchemaInvariantsAsync");
        reconcilerSource.Should().Contain("ix_practice_sessions_student_course_mode_started");
        reconcilerSource.Should().Contain("col1 != \"student_id\"");
        reconcilerSource.Should().Contain("col2 != \"course_id\"");
        reconcilerSource.Should().Contain("col3 != \"practice_mode\"");
        reconcilerSource.Should().Contain("col4 != \"started_at\"");

        reconcilerSource.Should().Contain("\"ck_appeal_requests_scope\"");
        reconcilerSource.Should().Contain("\"target_question_id\"");
        reconcilerSource.Should().Contain("\"target_item_id\"");
        reconcilerSource.Should().Contain("grading_finalized_at");
        reconcilerSource.Should().Contain("VerifyWave4AndRoleplaySchemaInvariantsAsync");
        reconcilerSource.Should().Contain("roleplay_retry_attempts");
        reconcilerSource.Should().Contain("ck_in_class_suspension");
        reconcilerSource.Should().Contain("writing_drafts");
        reconcilerSource.Should().Contain("cloze_audio");
    }
}
